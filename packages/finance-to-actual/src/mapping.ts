import { readFinAccounts } from '@boundarylabs/finance-tables';
import type { FinAccount } from '@boundarylabs/finance-tables';
import type Database from 'better-sqlite3';
import { isToolImportedId } from './ids.ts';
import type { ActualAccount, ActualPort, ActualTxn } from './port.ts';
import type { Prompter } from './prompt.ts';
import { similarity } from './similarity.ts';
import { applyActualSchema } from './state.ts';

export const MATCH_THRESHOLD = 0.7;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface AccountMapping {
  actualAccountId: string | null;
  cutoff: string | null;
  skipped: boolean;
  includeForeign: boolean;
}

export const mappingKey = (source: string, accountSourceId: string) => `${source}|${accountSourceId}`;

/** Every source with rows in `fin_accounts`. */
export function finSources(db: Database.Database): string[] {
  return db.prepare('SELECT DISTINCT source FROM fin_accounts ORDER BY source').pluck().all() as string[];
}

/**
 * The user's primary currency: the base currency foreign rows are converted to, or, with no foreign
 * rows, the currency most accounts use.
 */
export function primaryCurrency(db: Database.Database): string | null {
  const base = db.prepare('SELECT base_currency FROM fin_transactions WHERE base_currency IS NOT NULL GROUP BY base_currency ORDER BY count(*) DESC, base_currency LIMIT 1').pluck().get() as string | undefined;
  if (base) return base;
  return (db.prepare('SELECT currency FROM fin_accounts GROUP BY currency ORDER BY count(*) DESC, currency LIMIT 1').pluck().get() as string | undefined) ?? null;
}

/** For each finance account, the most similar Actual account by name plus institution, if it scores 0.7 or more. */
export function proposeMappings(finAccounts: FinAccount[], actualAccounts: ActualAccount[]): { fin: FinAccount; match: ActualAccount | null; score: number }[] {
  return finAccounts.map((fin) => {
    let best: ActualAccount | null = null;
    let score = 0;
    for (const a of actualAccounts) {
      const s = similarity(`${fin.name} ${fin.institution ?? ''}`, a.name);
      if (s > score) [best, score] = [a, s];
    }
    return score >= MATCH_THRESHOLD ? { fin, match: best, score } : { fin, match: null, score };
  });
}

/**
 * The proposed cutoff for an Actual account: the date of its earliest live transaction that this
 * tool did not write and that is not the starting balance, or null when there is none.
 */
export function proposeCutoff(txns: ActualTxn[], sources: string[]): string | null {
  const dates = txns.filter((t) => !t.deleted && !t.startingBalance && !isToolImportedId(t.importedId, sources)).map((t) => t.date).sort();
  return dates[0] ?? null;
}

/** The confirmed mapping for one budget, keyed `<source>|<account_source_id>`. */
export function currentMapping(db: Database.Database, budgetId: string): Map<string, AccountMapping> {
  const rows = db.prepare('SELECT source, account_source_id, actual_account_id, cutoff_date, skipped, include_foreign FROM actual_account_map WHERE budget_id = ?').all(budgetId) as
    { source: string; account_source_id: string; actual_account_id: string | null; cutoff_date: string | null; skipped: number; include_foreign: number }[];
  return new Map(rows.map((r) => [mappingKey(r.source, r.account_source_id), {
    actualAccountId: r.actual_account_id, cutoff: r.cutoff_date, skipped: r.skipped === 1, includeForeign: r.include_foreign === 1,
  }]));
}

function saveMapping(db: Database.Database, fin: FinAccount, budgetId: string, m: AccountMapping, now: Date): void {
  db.prepare(
    `INSERT INTO actual_account_map (source, account_source_id, budget_id, actual_account_id, cutoff_date, skipped, include_foreign, confirmed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (source, account_source_id, budget_id) DO UPDATE SET actual_account_id = excluded.actual_account_id,
       cutoff_date = excluded.cutoff_date, skipped = excluded.skipped, include_foreign = excluded.include_foreign, confirmed_at = excluded.confirmed_at`
  ).run(fin.source, fin.sourceId, budgetId, m.actualAccountId, m.cutoff, m.skipped ? 1 : 0, m.includeForeign ? 1 : 0, now.toISOString());
}

async function askCutoff(prompter: Prompter, proposal: string | null, previous: string | null | undefined): Promise<string | null> {
  const prev = previous === undefined ? '' : `; previous budget: ${previous ?? 'none'}`;
  for (;;) {
    const answer = (await prompter.text(`Import only transactions dated before (YYYY-MM-DD, - for no cutoff${prev})`, proposal ?? '-')).trim();
    if (answer === '-' || answer === '') return null;
    if (DATE.test(answer) && !Number.isNaN(Date.parse(answer))) return answer;
    prompter.say(`${answer} is not a date like 2025-01-31.`);
  }
}

/**
 * Builds or revises the account mapping for the port's budget. Each finance account (all of them,
 * or only those without a mapping for this budget) is shown with its proposed match; the user
 * accepts it, picks another Actual account, creates one, or skips. Accounts in another currency
 * than the primary one are skipped unless the user includes them with base amounts.
 */
export async function runMap(db: Database.Database, port: ActualPort, prompter: Prompter, opts: { now: Date; onlyUnmapped: boolean }): Promise<void> {
  applyActualSchema(db);
  const budgetId = port.budgetId;
  const existing = currentMapping(db, budgetId);
  const finAccounts = readFinAccounts(db).filter((a) => !opts.onlyUnmapped || !existing.has(mappingKey(a.source, a.sourceId)));
  if (!finAccounts.length) return;
  const sources = finSources(db);
  const primary = primaryCurrency(db);
  const actualAccounts = await port.accounts();
  const previousCutoff = db.prepare(
    'SELECT cutoff_date FROM actual_account_map WHERE source = ? AND account_source_id = ? AND budget_id <> ? AND skipped = 0 ORDER BY confirmed_at DESC LIMIT 1'
  ).pluck();

  for (const { fin, match, score } of proposeMappings(finAccounts, actualAccounts)) {
    const describe = `${fin.name}${fin.institution ? ` (${fin.institution})` : ''}, ${fin.kind}, ${fin.currency}${fin.closedOn ? `, closed ${fin.closedOn}` : ''}`;
    prompter.say(`\n${fin.source} ${fin.sourceId}: ${describe}`);
    const skip: AccountMapping = { actualAccountId: null, cutoff: null, skipped: true, includeForeign: false };
    let includeForeign = false;
    if (primary && fin.currency !== primary) {
      if (!(await prompter.confirm(`${fin.name} is in ${fin.currency}, not ${primary}: include using base amounts?`))) {
        saveMapping(db, fin, budgetId, skip, opts.now);
        continue;
      }
      includeForeign = true;
    }
    const options = [
      ...(match ? [`Accept ${match.name} (similarity ${score.toFixed(2)})`] : []),
      'Pick another Actual account',
      `Create a new Actual account "${fin.name}"${fin.excludedFromTotals ? ', off budget' : ''}${fin.closedOn ? ', closed' : ''}`,
      'Skip',
    ];
    const choice = options[await prompter.choose(match ? `Proposed: ${match.name}` : 'No Actual account matches.', options)];
    let actualAccountId: string;
    let proposal: string | null = null;
    if (choice.startsWith('Skip')) {
      saveMapping(db, fin, budgetId, skip, opts.now);
      continue;
    } else if (choice.startsWith('Create')) {
      actualAccountId = await port.createAccount({ name: fin.name, offbudget: fin.excludedFromTotals });
      if (fin.closedOn) await port.closeAccount(actualAccountId);
    } else {
      const target = choice.startsWith('Accept')
        ? match!
        : actualAccounts[await prompter.choose('Which Actual account?', actualAccounts.map((a) => `${a.name}${a.closed ? ' (closed)' : ''}${a.offbudget ? ' (off budget)' : ''}`))];
      actualAccountId = target.id;
      proposal = proposeCutoff(await port.transactions(actualAccountId), sources);
    }
    const prev = previousCutoff.get(fin.source, fin.sourceId, budgetId) as string | null | undefined;
    const cutoff = choice.startsWith('Create') ? null : await askCutoff(prompter, proposal, prev);
    saveMapping(db, fin, budgetId, { actualAccountId, cutoff, skipped: false, includeForeign }, opts.now);
  }
}
