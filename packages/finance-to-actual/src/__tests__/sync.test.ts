import { insertFinBalance, upsertFinCategory, upsertFinRecurring, upsertFinTransaction } from '@boundarylabs/finance-tables';
import { describe, expect, it } from 'vitest';
import { runSync } from '../sync.ts';
import { fakeActual } from '../testing/fakeActual.ts';
import type { FakeInit } from '../testing/fakeActual.ts';
import { emptyDb, finAccount, finTxn, NOW, scripted } from './helpers.ts';

function fixture() {
  const db = emptyDb([finAccount('asset:1', 'Checking'), finAccount('asset:2', 'Card', { kind: 'liability' })]);
  const map = db.prepare(`INSERT INTO actual_account_map VALUES ('lunchmoney', ?, ?, ?, ?, 0, 0, '2025-02-15')`);
  for (const budget of ['budget-1', 'budget-2']) {
    map.run('asset:1', budget, 'a1', '2025-01-10');
    map.run('asset:2', budget, 'a2', null);
  }
  upsertFinCategory(db, { source: 'lunchmoney', sourceId: '10', name: 'Groceries', groupName: 'Food', isIncome: false, archived: false, extra: {} }, NOW);
  for (const t of [
    finTxn('t1', { date: '2024-06-05', amount: -20000, categorySourceId: '10', tags: ['coffee'] }),
    finTxn('p1', { date: '2024-07-01', amount: -10000 }),
    finTxn('c1', { date: '2024-07-01', amount: -6000, parentSourceId: 'p1', categorySourceId: '10' }),
    finTxn('c2', { date: '2024-07-01', amount: -4000, parentSourceId: 'p1' }),
    finTxn('t3', { date: '2024-08-01', amount: -5000, accountSourceId: 'asset:2' }),
    finTxn('tCut', { date: '2025-01-15', amount: -700 }),
  ]) upsertFinTransaction(db, t, NOW);
  upsertFinRecurring(db, { source: 'lunchmoney', sourceId: '501', accountSourceId: 'asset:1', payee: 'Example Streaming', amount: -1299, currency: 'USD',
    categorySourceId: null, frequency: 'monthly', interval: 1, startDate: '2023-01-15', endDate: null, extra: {} }, NOW);
  insertFinBalance(db, { source: 'lunchmoney', accountSourceId: 'asset:1', asOf: NOW.toISOString(), balance: 97500, currency: 'USD' });
  return db;
}

const actual = (over: FakeInit = {}) => fakeActual({
  accounts: [{ id: 'a1', name: 'Checking', offbudget: false, closed: false }, { id: 'a2', name: 'Card', offbudget: false, closed: false }],
  txns: [
    { accountId: 'a1', date: '2025-03-01', amount: 100000, startingBalance: true },
    { accountId: 'a1', date: '2025-03-05', amount: -2500, importedId: 'bank-1' },
  ],
  ...over,
});
const opts = { yes: true, dryRun: false, recurring: false, now: NOW };
const mutations = (port: ReturnType<typeof fakeActual>) => port.state.calls.filter((c) => !c.startsWith('say'));

describe('runSync', () => {
  it('adds every eligible transaction, keeps balances, and records what it imported', async () => {
    const db = fixture();
    const port = actual();
    const balances = [await port.balance('a1'), await port.balance('a2')];
    const result = await runSync(db, port, scripted(), opts);
    expect(result.outcome).toBe('ok');
    const added = port.state.txns.filter((t) => t.importedId?.startsWith('lunchmoney:')).map((t) => t.importedId);
    expect(added.sort()).toEqual(['lunchmoney:p1', 'lunchmoney:t1', 'lunchmoney:t3']);
    expect(port.state.txns.find((t) => t.importedId === 'lunchmoney:t1')).toMatchObject({ notes: '#coffee', categoryId: expect.stringMatching(/^cat-/) });
    expect(port.state.txns.filter((t) => t.parentId !== null)).toHaveLength(2);
    expect([await port.balance('a1'), await port.balance('a2')]).toEqual(balances);
    expect(port.state.txns.find((t) => t.startingBalance)).toMatchObject({ amount: 130000, date: '2024-06-04' });
    expect(port.state.tags).toEqual(['coffee']);
    expect(db.prepare('SELECT source_id FROM actual_imported WHERE budget_id = ? ORDER BY source_id').pluck().all('budget-1')).toEqual(['p1', 't1', 't3']);
    expect(db.prepare("SELECT actual_id FROM actual_imported WHERE source_id = 't1'").pluck().get()).toMatch(/^txn-/);
    const balanceWarn = db.prepare("SELECT message FROM actual_events WHERE kind = 'balance'").pluck().all();
    expect(balanceWarn).toEqual([]);
  });

  it('changes nothing on a second run', async () => {
    const db = fixture();
    const port = actual();
    await runSync(db, port, scripted(), opts);
    const before = mutations(port).length;
    expect((await runSync(db, port, scripted(), opts)).outcome).toBe('ok');
    expect(mutations(port).slice(before)).toEqual([]);
  });

  it('logs a failing account and still imports the others', async () => {
    const db = fixture();
    const port = actual({ failAddFor: ['a2'] });
    const result = await runSync(db, port, scripted(), opts);
    expect(result.outcome).toBe('error');
    expect(db.prepare("SELECT message FROM actual_events WHERE level = 'error'").pluck().all()).toEqual(['Adding 1 transactions to Card failed: fake failure for a2']);
    expect(port.state.txns.some((t) => t.importedId === 'lunchmoney:t1')).toBe(true);
    expect(db.prepare("SELECT count(*) FROM actual_imported WHERE source_id = 't3'").pluck().get()).toBe(0);
  });

  it('writes nothing on a dry run, and shows the plan', async () => {
    const db = fixture();
    const port = actual();
    const said: string[] = [];
    const prompter = { ...scripted(), say: (l: string) => said.push(l) };
    expect((await runSync(db, port, prompter, { ...opts, dryRun: true, recurring: true })).outcome).toBe('dry-run');
    expect(mutations(port)).toEqual([]);
    const text = said.join('\n');
    expect(text).toContain('Checking: add 2, 2024-06-05 to 2024-07-01, cutoff 2025-01-10');
    expect(text).toContain('starting balance 1000.00 on 2025-03-01 → 1300.00 on 2024-06-04');
    expect(text).toContain('Card: add 1, 2024-08-01 to 2024-08-01, no cutoff');
    expect(text).toContain('create a starting balance of 50.00 on 2024-07-31');
    expect(text).toContain('Skipped: cutoff 1');
    expect(text).toContain('Schedules: create 1');
  });

  it('writes nothing when the plan is declined', async () => {
    const db = fixture();
    const port = actual();
    expect((await runSync(db, port, scripted({ confirm: [false] }), { ...opts, yes: false })).outcome).toBe('cancelled');
    expect(mutations(port)).toEqual([]);
  });

  it('creates schedules with --recurring', async () => {
    const db = fixture();
    const port = actual();
    await runSync(db, port, scripted(), { ...opts, recurring: true });
    expect(port.state.schedules.map((s) => s.name)).toEqual(['Example Streaming (lunchmoney 501)']);
  });

  it('imports everything again into a rebuilt budget', async () => {
    const db = fixture();
    await runSync(db, actual(), scripted(), opts);
    const rebuilt = actual({ budgetId: 'budget-2' });
    await runSync(db, rebuilt, scripted(), opts);
    expect(rebuilt.state.txns.filter((t) => t.importedId?.startsWith('lunchmoney:'))).toHaveLength(3);
  });

  it('stops with --yes when an account is unmapped, naming it', async () => {
    const db = fixture();
    db.prepare("DELETE FROM actual_account_map WHERE account_source_id = 'asset:2'").run();
    await expect(runSync(db, actual(), scripted(), opts)).rejects.toThrow('Unmapped accounts: lunchmoney asset:2 (Card)');
    expect(db.prepare('SELECT outcome FROM actual_runs').pluck().get()).toBe('error');
  });

  it('warns when an Actual balance differs from the source', async () => {
    const db = fixture();
    insertFinBalance(db, { source: 'lunchmoney', accountSourceId: 'asset:1', asOf: '2025-02-16T00:00:00.000Z', balance: 12345, currency: 'USD' });
    await runSync(db, actual(), scripted(), opts);
    expect(db.prepare("SELECT message FROM actual_events WHERE kind = 'balance'").pluck().all()).toEqual(['Checking: Actual has 975.00, lunchmoney asset:1 reported 123.45']);
  });
});
