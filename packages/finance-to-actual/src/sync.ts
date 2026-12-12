import { fromMinorUnits, latestBalances, readFinAccounts, readFinCategories, readFinTransactions } from '@boundarylabs/finance-tables';
import type Database from 'better-sqlite3';
import { ensureCategories } from './categories.ts';
import { buildImportPlan } from './importPlan.ts';
import { currentMapping, mappingKey, runMap } from './mapping.ts';
import { planText } from './planText.ts';
import type { AccountBalancePlan } from './planText.ts';
import type { ActualPort } from './port.ts';
import type { Prompter } from './prompt.ts';
import { applySchedules, planSchedules } from './recurring.ts';
import type { SchedulePlan } from './recurring.ts';
import { applyStartingBalance, balanceUndone, originalStartingDate, overlapWarning, planStartingBalance } from './startingBalance.ts';
import { applyActualSchema, finishRun, logEvent, startRun } from './state.ts';

export interface SyncOptions {
  /** Write without asking; unmapped accounts are then an error. */
  yes: boolean;
  /** Show the plan and stop. */
  dryRun: boolean;
  /** Also create schedules for recurring items. */
  recurring: boolean;
  now: Date;
}

export type SyncOutcome = 'ok' | 'error' | 'cancelled' | 'dry-run';

const PLACEHOLDER = 'finance-to-actual-category:';
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Every mapped, not skipped Actual account with the cutoff of the first finance account mapped to it. */
function mappedAccounts(db: Database.Database, budgetId: string): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const m of currentMapping(db, budgetId).values()) {
    if (!m.skipped && m.actualAccountId && !out.has(m.actualAccountId)) out.set(m.actualAccountId, m.cutoff);
  }
  return out;
}

async function ensureMapped(db: Database.Database, port: ActualPort, prompter: Prompter, opts: SyncOptions): Promise<void> {
  const mapping = currentMapping(db, port.budgetId);
  const unmapped = readFinAccounts(db).filter((a) => !mapping.has(mappingKey(a.source, a.sourceId)));
  if (!unmapped.length) return;
  if (opts.yes || opts.dryRun) {
    throw new Error(`Unmapped accounts: ${unmapped.map((a) => `${a.source} ${a.sourceId} (${a.name})`).join(', ')}. Run finance-to-actual map first.`);
  }
  await runMap(db, port, prompter, { now: opts.now, onlyUnmapped: true });
}

/**
 * `finance-to-actual sync`: maps any unmapped accounts, plans what to add (and with `recurring`,
 * which schedules to create), shows the plan, and after confirmation writes it: transactions per
 * account, then `actual_imported`, then each account's starting balance from Actual's new state.
 * A failure on one account is logged and the run goes on. Finally each Actual balance is compared
 * with the source's latest reported balance; differences are logged, not corrected.
 */
export async function runSync(db: Database.Database, port: ActualPort, prompter: Prompter, opts: SyncOptions): Promise<{ runId: number; outcome: SyncOutcome }> {
  applyActualSchema(db);
  const budgetId = port.budgetId;
  const runId = startRun(db, 'sync', budgetId, opts.now);
  const counts: Record<string, number> = { added: 0, balances: 0, schedules: 0, errors: 0 };
  const error = (kind: string, msg: string, subject: { source?: string; sourceId?: string; actualId?: string } = {}) => {
    counts.errors++;
    logEvent(db, runId, { level: 'error', kind, message: msg, ...subject });
  };
  try {
    await ensureMapped(db, port, prompter, opts);
    const names = new Map((await port.accounts()).map((a) => [a.id, a.name]));

    // Categories are only created once the plan is confirmed; until then they are placeholders.
    const used = new Set(readFinTransactions(db).filter((t) => !t.removedAt && t.categorySourceId !== null).map((t) => `${t.source}|${t.categorySourceId}`));
    const categories = readFinCategories(db).filter((c) => used.has(`${c.source}|${c.sourceId}`));
    const placeholders = new Map(categories.map((c) => [`${c.source}|${c.sourceId}`, `${PLACEHOLDER}${c.source}|${c.sourceId}`]));
    const plan = await buildImportPlan(db, port, budgetId, placeholders);

    const accounts = mappedAccounts(db, budgetId);
    const balances = new Map<string, AccountBalancePlan>();
    for (const [accountId, cutoff] of accounts) {
      const warnings: string[] = [];
      const overlap = overlapWarning(cutoff, await originalStartingDate(db, port, budgetId, accountId));
      if (overlap) warnings.push(overlap);
      if (balanceUndone(db, budgetId, accountId)) {
        warnings.push('undo-balance restored this starting balance, so it is left alone');
        balances.set(accountId, { change: null, warnings });
        continue;
      }
      const planned = plan.accounts.filter((a) => a.actualAccountId === accountId).flatMap((a) => a.add);
      const change = await planStartingBalance(db, port, budgetId, accountId, planned);
      if (change?.warning) warnings.push(change.warning);
      balances.set(accountId, { change, warnings });
    }
    const schedules: SchedulePlan | null = opts.recurring ? await planSchedules(db, port, budgetId, opts.now.toISOString().slice(0, 10)) : null;
    prompter.say(planText(plan, balances, schedules, names));

    if (opts.dryRun) {
      finishRun(db, runId, 'dry-run', counts, null, opts.now);
      return { runId, outcome: 'dry-run' };
    }
    const toAdd = plan.accounts.reduce((n, a) => n + a.add.length, 0);
    const anything = toAdd || [...balances.values()].some((b) => b.change) || schedules?.create.length;
    if (anything && !opts.yes && !(await prompter.confirm('Write this to Actual?'))) {
      finishRun(db, runId, 'cancelled', counts, null, opts.now);
      return { runId, outcome: 'cancelled' };
    }

    for (const e of plan.errors) error('plan', e.message, { source: e.source, sourceId: e.sourceId });

    if (toAdd) {
      const existingTags = new Set(await port.tags());
      for (const tag of plan.tags) if (!existingTags.has(tag)) await port.createTag(tag);
      const needed = new Set(plan.accounts.flatMap((a) => a.add.flatMap((t) => [t.categoryId, ...(t.subtransactions ?? []).map((s) => s.categoryId)])));
      const real = await ensureCategories(port, categories.filter((c) => needed.has(placeholders.get(`${c.source}|${c.sourceId}`)!)));
      const resolve = (id: string | null) => (id?.startsWith(PLACEHOLDER) ? (real.get(id.slice(PLACEHOLDER.length)) ?? null) : id);
      for (const t of plan.accounts.flatMap((a) => a.add)) {
        t.categoryId = resolve(t.categoryId);
        for (const s of t.subtransactions ?? []) s.categoryId = resolve(s.categoryId);
      }
    }

    const record = db.prepare('INSERT OR IGNORE INTO actual_imported (budget_id, source, source_id, actual_id, run_id, imported_at) VALUES (?, ?, ?, ?, ?, ?)');
    for (const a of plan.accounts) {
      if (!a.add.length) continue;
      try {
        await port.addTransactions(a.actualAccountId, a.add);
      } catch (e) {
        error('add', `Adding ${a.add.length} transactions to ${names.get(a.actualAccountId) ?? a.actualAccountId} failed: ${message(e)}`, { actualId: a.actualAccountId });
        continue;
      }
      const ids = new Map((await port.transactions(a.actualAccountId)).filter((t) => t.importedId && !t.parentId).map((t) => [t.importedId!, t.id]));
      db.transaction(() => {
        for (const t of a.add) {
          const sep = t.importedId.indexOf(':');
          record.run(budgetId, t.importedId.slice(0, sep), t.importedId.slice(sep + 1), ids.get(t.importedId) ?? null, runId, opts.now.toISOString());
        }
      })();
      counts.added += a.add.length;
    }

    for (const accountId of accounts.keys()) {
      if (balanceUndone(db, budgetId, accountId)) continue;
      try {
        const change = await planStartingBalance(db, port, budgetId, accountId);
        if (!change) continue;
        await applyStartingBalance(db, port, budgetId, accountId, change, runId);
        counts.balances++;
        logEvent(db, runId, { level: 'info', kind: 'starting-balance', actualId: accountId, message: change.kind });
        if (change.warning) logEvent(db, runId, { level: 'warn', kind: 'starting-balance', actualId: accountId, message: change.warning });
      } catch (e) {
        error('starting-balance', `Starting balance of ${names.get(accountId) ?? accountId} not changed: ${message(e)}`, { actualId: accountId });
      }
    }

    if (schedules?.create.length) {
      try {
        await applySchedules(db, port, budgetId, schedules, runId);
        counts.schedules += schedules.create.length;
      } catch (e) {
        error('schedule', `Creating schedules failed: ${message(e)}`);
      }
    }

    await compareBalances(db, port, runId, names);
    const outcome = counts.errors ? 'error' : 'ok';
    finishRun(db, runId, outcome, counts, null, opts.now);
    return { runId, outcome };
  } catch (e) {
    finishRun(db, runId, 'error', counts, message(e), opts.now);
    throw e;
  }
}

/** Logs a warning for each mapped account whose Actual balance differs from the source's latest balance. */
async function compareBalances(db: Database.Database, port: ActualPort, runId: number, names: Map<string, string>): Promise<void> {
  const mapping = currentMapping(db, port.budgetId);
  const perActual = new Map<string, number>();
  for (const m of mapping.values()) if (m.actualAccountId && !m.skipped) perActual.set(m.actualAccountId, (perActual.get(m.actualAccountId) ?? 0) + 1);
  for (const b of latestBalances(db)) {
    const m = mapping.get(mappingKey(b.source, b.accountSourceId));
    // Shared or foreign accounts can't be compared one to one.
    if (!m?.actualAccountId || m.skipped || m.includeForeign || perActual.get(m.actualAccountId) !== 1) continue;
    const actual = await port.balance(m.actualAccountId);
    if (actual === b.balance) continue;
    logEvent(db, runId, {
      level: 'warn', kind: 'balance', source: b.source, sourceId: b.accountSourceId, actualId: m.actualAccountId,
      message: `${names.get(m.actualAccountId) ?? m.actualAccountId}: Actual has ${fromMinorUnits(actual, b.currency)}, ${b.source} ${b.accountSourceId} reported ${fromMinorUnits(b.balance, b.currency)}`,
    });
  }
}

/** `finance-to-actual recurring`: the schedule step alone, with the same plan-and-confirm flow. */
export async function runRecurring(db: Database.Database, port: ActualPort, prompter: Prompter, opts: Omit<SyncOptions, 'recurring'>): Promise<{ runId: number; outcome: SyncOutcome }> {
  applyActualSchema(db);
  const runId = startRun(db, 'recurring', port.budgetId, opts.now);
  try {
    const names = new Map((await port.accounts()).map((a) => [a.id, a.name]));
    const plan = await planSchedules(db, port, port.budgetId, opts.now.toISOString().slice(0, 10));
    prompter.say(planText(null, new Map(), plan, names));
    if (opts.dryRun) {
      finishRun(db, runId, 'dry-run', {}, null, opts.now);
      return { runId, outcome: 'dry-run' };
    }
    if (plan.create.length && !opts.yes && !(await prompter.confirm('Create these schedules in Actual?'))) {
      finishRun(db, runId, 'cancelled', {}, null, opts.now);
      return { runId, outcome: 'cancelled' };
    }
    await applySchedules(db, port, port.budgetId, plan, runId);
    finishRun(db, runId, 'ok', { schedules: plan.create.length }, null, opts.now);
    return { runId, outcome: 'ok' };
  } catch (e) {
    finishRun(db, runId, 'error', {}, message(e), opts.now);
    throw e;
  }
}
