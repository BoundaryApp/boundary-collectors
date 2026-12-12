import { fromMinorUnits } from '@boundarylabs/finance-tables';
import type Database from 'better-sqlite3';
import { isSourceImportedId, startingBalanceImportedId } from './ids.ts';
import { finSources } from './mapping.ts';
import type { ActualPort, ActualTxn } from './port.ts';

type Point = { amount: number; date: string };

export type BalanceChange = { warning?: string } & (
  | { kind: 'adjust'; txnId: string; from: Point; to: Point }
  | { kind: 'create'; amount: number; date: string }
  | { kind: 'update-created'; txnId: string; to: Point }
);

interface Adjustment {
  original_amount: number;
  original_date: string | null;
  created_by_tool: number;
  undone_at: string | null;
}

const money = (minor: number) => fromMinorUnits(minor, 'USD');
const dayBefore = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

function adjustment(db: Database.Database, budgetId: string, accountId: string): Adjustment | undefined {
  return db.prepare('SELECT original_amount, original_date, created_by_tool, undone_at FROM actual_balance_adjustments WHERE budget_id = ? AND actual_account_id = ?')
    .get(budgetId, accountId) as Adjustment | undefined;
}

/** The starting balance's date before this tool changed it, for the overlap warning. */
export async function originalStartingDate(db: Database.Database, port: ActualPort, budgetId: string, accountId: string): Promise<string | null> {
  const record = adjustment(db, budgetId, accountId);
  if (record) return record.original_date;
  const flagged = (await port.transactions(accountId)).filter((t) => !t.deleted && t.startingBalance);
  return flagged.length === 1 ? flagged[0].date : null;
}

/** True when `undo-balance` restored this account's starting balance; `sync` then leaves it alone. */
export function balanceUndone(db: Database.Database, budgetId: string, accountId: string): boolean {
  return !!adjustment(db, budgetId, accountId)?.undone_at;
}

/**
 * The change that keeps an account's balance what it was before history was imported, computed
 * from the state of Actual so reruns and interrupted runs converge. With one flagged starting
 * balance: its original amount minus the sum of imported transactions, dated the earlier of its
 * original date and the day before the first import. With none, or more than one: a starting
 * balance of the tool's own for −(sum imported). Null when nothing needs to change. `planned` are
 * transactions about to be added, counted as imported, so a plan can show the change before writing.
 */
export async function planStartingBalance(
  db: Database.Database, port: ActualPort, budgetId: string, accountId: string, planned: { date: string; amount: number }[] = []
): Promise<BalanceChange | null> {
  const record = adjustment(db, budgetId, accountId);
  if (record?.undone_at) return null;
  const txns = await port.transactions(accountId);
  const sources = finSources(db);
  const imported: { date: string; amount: number }[] = [
    ...txns.filter((t) => !t.deleted && t.parentId === null && isSourceImportedId(t.importedId, sources)),
    ...planned,
  ];
  if (!imported.length && !record) return null;
  const sum = imported.reduce((s, t) => s + t.amount, 0);
  const earliest = imported.map((t) => t.date).sort()[0];

  const ownId = startingBalanceImportedId(accountId);
  const own = txns.find((t) => !t.deleted && t.importedId === ownId);
  const flagged = txns.filter((t) => !t.deleted && t.startingBalance);
  if (flagged.length === 1 && !own && !record?.created_by_tool) {
    const sb: ActualTxn = flagged[0];
    const original: Point = record ? { amount: record.original_amount, date: record.original_date ?? sb.date } : { amount: sb.amount, date: sb.date };
    const to: Point = { amount: original.amount - sum, date: earliest ? [original.date, dayBefore(earliest)].sort()[0] : original.date };
    if (sb.amount === to.amount && sb.date === to.date) return null;
    return { kind: 'adjust', txnId: sb.id, from: { amount: sb.amount, date: sb.date }, to };
  }

  const warning = flagged.length > 1 ? `${accountId} has ${flagged.length} starting balances; finance-to-actual adds its own instead of changing them` : undefined;
  const to: Point = { amount: -sum, date: earliest ? dayBefore(earliest) : (own?.date ?? '') };
  if (own) {
    if (own.amount === to.amount && own.date === to.date) return null;
    return { kind: 'update-created', txnId: own.id, to, warning };
  }
  if (to.amount === 0) return null;
  return { kind: 'create', amount: to.amount, date: to.date, warning };
}

/** Applies a planned change, recording the original starting balance the first time the account is touched. */
export async function applyStartingBalance(db: Database.Database, port: ActualPort, budgetId: string, accountId: string, change: BalanceChange, runId: number): Promise<void> {
  const record = db.prepare(
    `INSERT INTO actual_balance_adjustments (budget_id, actual_account_id, original_amount, original_date, created_by_tool, first_run_id)
     VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`
  );
  if (change.kind === 'adjust') {
    record.run(budgetId, accountId, change.from.amount, change.from.date, 0, runId);
    await port.updateTransaction(change.txnId, change.to);
  } else if (change.kind === 'create') {
    record.run(budgetId, accountId, 0, null, 1, runId);
    await port.addTransactions(accountId, [{
      date: change.date, amount: change.amount, payeeName: 'Starting Balance', importedPayee: null, categoryId: null, cleared: true,
      notes: 'Added by finance-to-actual so imported history leaves the balance unchanged', importedId: startingBalanceImportedId(accountId),
    }]);
  } else {
    record.run(budgetId, accountId, 0, null, 1, runId);
    await port.updateTransaction(change.txnId, change.to);
  }
}

/** Restores the original starting balance, or deletes the one this tool created. Returns what it did. */
export async function undoBalance(db: Database.Database, port: ActualPort, budgetId: string, accountId: string): Promise<string> {
  const record = adjustment(db, budgetId, accountId);
  if (!record || record.undone_at) throw new Error(`finance-to-actual has not changed the starting balance of ${accountId} in this budget.`);
  const txns = await port.transactions(accountId);
  let done: string;
  if (record.created_by_tool) {
    const own = txns.find((t) => !t.deleted && t.importedId === startingBalanceImportedId(accountId));
    if (own) await port.deleteTransaction(own.id);
    done = `Deleted the starting balance finance-to-actual created in ${accountId}.`;
  } else {
    const flagged = txns.filter((t) => !t.deleted && t.startingBalance);
    if (flagged.length !== 1) throw new Error(`${accountId} has ${flagged.length} starting balances; restore ${money(record.original_amount)} on ${record.original_date} by hand.`);
    await port.updateTransaction(flagged[0].id, { amount: record.original_amount, date: record.original_date! });
    done = `Restored the starting balance of ${accountId} to ${money(record.original_amount)} on ${record.original_date}.`;
  }
  db.prepare('UPDATE actual_balance_adjustments SET undone_at = ? WHERE budget_id = ? AND actual_account_id = ?').run(new Date().toISOString(), budgetId, accountId);
  return done;
}

/** A warning when the cutoff falls after the starting balance: bank-synced rows and imported history may overlap there. */
export function overlapWarning(cutoff: string | null, startingBalanceDate: string | null): string | null {
  if (!cutoff || !startingBalanceDate || cutoff <= startingBalanceDate) return null;
  return `The cutoff ${cutoff} is after the starting balance on ${startingBalanceDate}: transactions between them may be both imported and bank-synced.`;
}
