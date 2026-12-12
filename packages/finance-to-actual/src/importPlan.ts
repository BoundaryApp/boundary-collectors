import { fromMinorUnits, readFinTransactions } from '@boundarylabs/finance-tables';
import type { FinTransaction } from '@boundarylabs/finance-tables';
import type Database from 'better-sqlite3';
import { importedIdOf } from './ids.ts';
import { currentMapping, mappingKey, primaryCurrency } from './mapping.ts';
import type { ActualPort, NewActualTxn } from './port.ts';

export interface AccountPlan {
  actualAccountId: string;
  /** The mapping's key, `<source>|<account_source_id>`. */
  key: string;
  cutoff: string | null;
  add: NewActualTxn[];
  firstDate: string | null;
  lastDate: string | null;
  /** Transactions imported earlier that the current cutoff would now leave out. They stay in Actual. */
  pastCutoffAlreadyImported: number;
}

export type SkipReason = 'imported' | 'pending' | 'removed' | 'unmapped' | 'cutoff' | 'bad-split';

export interface ImportPlan {
  accounts: AccountPlan[];
  skipped: Record<SkipReason, number>;
  errors: { source: string; sourceId: string; message: string }[];
  /** Tag names the notes use, for `createTag`. */
  tags: string[];
}

const tagName = (t: string) => t.trim().replace(/\s+/g, '-');
const rowKey = (source: string, sourceId: string) => `${source}|${sourceId}`;
const joinNotes = (...parts: (string | null)[]) => parts.filter((p) => p).join(' ') || null;

/** Every `imported_id` in the budget, deleted transactions included. */
async function importedIdsInBudget(port: ActualPort): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const a of await port.accounts()) {
    for (const t of await port.transactions(a.id)) if (t.importedId) ids.add(t.importedId);
  }
  return ids;
}

/**
 * What `sync` would add to the budget: per mapped account, the transactions that are not pending,
 * not removed, dated before the account's cutoff, and not already there. A transaction is already
 * there when its `imported_id` is in the budget (deleted rows count) or `actual_imported` records
 * it for this budget. A split is one transaction with a subtransaction per child.
 */
export async function buildImportPlan(db: Database.Database, port: ActualPort, budgetId: string, categoryIds: Map<string, string>): Promise<ImportPlan> {
  const mapping = currentMapping(db, budgetId);
  const primary = primaryCurrency(db);
  const inBudget = await importedIdsInBudget(port);
  const recorded = new Set((db.prepare('SELECT source, source_id FROM actual_imported WHERE budget_id = ?').all(budgetId) as { source: string; source_id: string }[])
    .map((r) => rowKey(r.source, r.source_id)));

  const all = readFinTransactions(db);
  const byKey = new Map(all.map((t) => [rowKey(t.source, t.sourceId), t]));
  const children = new Map<string, FinTransaction[]>();
  for (const t of all) {
    if (t.parentSourceId === null || t.removedAt) continue;
    const k = rowKey(t.source, t.parentSourceId);
    children.set(k, [...(children.get(k) ?? []), t]);
  }

  const plan: ImportPlan = { accounts: [], skipped: { imported: 0, pending: 0, removed: 0, unmapped: 0, cutoff: 0, 'bad-split': 0 }, errors: [], tags: [] };
  const tags = new Set<string>();
  const plans = new Map<string, AccountPlan>();
  const accountPlan = (key: string, actualAccountId: string, cutoff: string | null) => {
    let p = plans.get(key);
    if (!p) plans.set(key, (p = { actualAccountId, key, cutoff, add: [], firstDate: null, lastDate: null, pastCutoffAlreadyImported: 0 }));
    return p;
  };

  // In the account's currency: the amount itself, or for a foreign row its base amount.
  const amountOf = (t: FinTransaction): { amount: number; note: string | null } | null => {
    if (!primary || t.currency === primary) return { amount: t.amount, note: null };
    if (t.baseAmount === null) return null;
    return { amount: t.baseAmount, note: `(original ${fromMinorUnits(t.amount, t.currency)} ${t.currency})` };
  };

  for (const t of all) {
    if (t.parentSourceId !== null && byKey.has(rowKey(t.source, t.parentSourceId))) continue;
    if (t.removedAt) { plan.skipped.removed++; continue; }
    if (t.status === 'pending') { plan.skipped.pending++; continue; }
    const key = mappingKey(t.source, t.accountSourceId);
    const m = mapping.get(key);
    if (!m || m.skipped || !m.actualAccountId) { plan.skipped.unmapped++; continue; }
    const p = accountPlan(key, m.actualAccountId, m.cutoff);
    const importedId = importedIdOf(t.source, t.sourceId);
    const pastCutoff = m.cutoff !== null && t.date >= m.cutoff;
    if (inBudget.has(importedId) || recorded.has(rowKey(t.source, t.sourceId))) {
      plan.skipped.imported++;
      if (pastCutoff) p.pastCutoffAlreadyImported++;
      continue;
    }
    if (pastCutoff) { plan.skipped.cutoff++; continue; }

    const fail = (message: string) => {
      plan.errors.push({ source: t.source, sourceId: t.sourceId, message });
      plan.skipped['bad-split']++;
    };
    const own = amountOf(t);
    if (!own) {
      plan.errors.push({ source: t.source, sourceId: t.sourceId, message: `No base amount for ${t.currency}; not imported` });
      continue;
    }
    const rowTags = t.tags.map(tagName).filter(Boolean);
    for (const tag of rowTags) tags.add(tag);
    const txn: NewActualTxn = {
      date: t.date, amount: own.amount, payeeName: t.payee || null, importedPayee: t.originalPayee, cleared: t.status === 'cleared', importedId,
      notes: joinNotes(t.notes, ...rowTags.map((tag) => `#${tag}`), own.note),
      categoryId: t.categorySourceId === null ? null : (categoryIds.get(rowKey(t.source, t.categorySourceId)) ?? null),
    };
    const kids = children.get(rowKey(t.source, t.sourceId));
    if (kids?.length) {
      const sum = kids.reduce((s, c) => s + c.amount, 0);
      if (sum !== t.amount || kids.some((c) => c.currency !== t.currency)) {
        fail(`Split children sum to ${fromMinorUnits(sum, t.currency)} ${t.currency}, the parent is ${fromMinorUnits(t.amount, t.currency)} ${t.currency}; not imported`);
        continue;
      }
      const subs = kids.map((c) => ({ c, a: amountOf(c) }));
      if (subs.some((s) => !s.a)) { fail('A split child has no base amount; not imported'); continue; }
      txn.categoryId = null;
      txn.subtransactions = subs.map(({ c, a }) => ({
        amount: a!.amount, notes: c.notes, categoryId: c.categorySourceId === null ? null : (categoryIds.get(rowKey(c.source, c.categorySourceId)) ?? null),
      }));
      // Base amounts are rounded separately; the last child absorbs the difference so the split balances.
      const drift = txn.amount - txn.subtransactions.reduce((s, x) => s + x.amount, 0);
      txn.subtransactions[txn.subtransactions.length - 1].amount += drift;
    }
    p.add.push(txn);
    if (!p.firstDate || t.date < p.firstDate) p.firstDate = t.date;
    if (!p.lastDate || t.date > p.lastDate) p.lastDate = t.date;
  }
  plan.accounts = [...plans.values()];
  plan.tags = [...tags].sort();
  return plan;
}
