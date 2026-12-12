import { upsertFinTransaction } from '@boundarylabs/finance-tables';
import { describe, expect, it } from 'vitest';
import { buildImportPlan } from '../importPlan.ts';
import { fakeActual } from '../testing/fakeActual.ts';
import { emptyDb, finAccount, finTxn, NOW } from './helpers.ts';

function setup() {
  const db = emptyDb([finAccount('asset:1', 'Checking'), finAccount('asset:2', 'Unmapped Card'), finAccount('asset:9', 'Euro Account', { currency: 'EUR' })]);
  const map = db.prepare(`INSERT INTO actual_account_map VALUES ('lunchmoney', ?, ?, ?, ?, ?, ?, '2025-02-15')`);
  for (const budget of ['budget-1', 'budget-2']) {
    map.run('asset:1', budget, 'a1', '2025-01-10', 0, 0);
    map.run('asset:9', budget, 'a9', null, 0, 1);
  }
  for (const t of [
    finTxn('t1', { date: '2024-06-05', amount: -1000, originalPayee: 'EXAMPLE PAYEE 1', categorySourceId: '10' }),
    finTxn('tDel', { date: '2024-06-06' }),
    finTxn('tRec', { date: '2024-06-07' }),
    finTxn('tCut', { date: '2025-01-10' }),
    finTxn('tPast', { date: '2025-01-20' }),
    finTxn('p1', { date: '2024-07-01', amount: -10000 }),
    finTxn('c1', { date: '2024-07-01', amount: -6000, parentSourceId: 'p1', categorySourceId: '10' }),
    finTxn('c2', { date: '2024-07-01', amount: -4000, parentSourceId: 'p1', categorySourceId: '11', notes: 'snacks' }),
    finTxn('p2', { date: '2024-07-02', amount: -1200 }),
    finTxn('c3', { date: '2024-07-02', amount: -500, parentSourceId: 'p2' }),
    finTxn('c4', { date: '2024-07-02', amount: -500, parentSourceId: 'p2' }),
    finTxn('t6', { date: '2024-08-01', amount: -450, notes: 'flat white', tags: ['coffee', 'with friends'], status: 'uncleared' }),
    finTxn('tPend', { date: '2024-08-02', status: 'pending' }),
    finTxn('tGone', { date: '2024-08-03' }),
    finTxn('tCard', { date: '2024-08-04', accountSourceId: 'asset:2' }),
    finTxn('tEur', { date: '2024-08-05', accountSourceId: 'asset:9', amount: -2000, currency: 'EUR', baseAmount: -2173, baseCurrency: 'USD' }),
    finTxn('tFx', { date: '2024-08-06', amount: -2000, currency: 'EUR', baseAmount: -2180, baseCurrency: 'USD', notes: 'Paris' }),
  ]) upsertFinTransaction(db, t, NOW);
  db.prepare("UPDATE fin_transactions SET removed_at = '2025-02-15' WHERE source_id = 'tGone'").run();
  db.prepare("INSERT INTO actual_imported VALUES ('budget-1', 'lunchmoney', 'tRec', 'x', 1, '2025-02-01')").run();
  db.prepare("INSERT INTO actual_imported VALUES ('budget-1', 'lunchmoney', 'tPast', 'y', 1, '2025-02-01')").run();
  return db;
}

const accounts = [{ id: 'a1', name: 'Checking', offbudget: false, closed: false }, { id: 'a9', name: 'Euro', offbudget: false, closed: false }];
const categoryIds = new Map([['lunchmoney|10', 'c-groc'], ['lunchmoney|11', 'c-coffee']]);

describe('buildImportPlan', () => {
  it('dedupes, applies cutoffs and counts what it skips', async () => {
    const db = setup();
    const port = fakeActual({ accounts, txns: [{ accountId: 'a1', date: '2024-06-06', amount: -1000, importedId: 'lunchmoney:tDel', deleted: true }] });
    const plan = await buildImportPlan(db, port, 'budget-1', categoryIds);
    const a1 = plan.accounts.find((a) => a.actualAccountId === 'a1')!;
    expect(a1.add.map((t) => t.importedId)).toEqual(['lunchmoney:t1', 'lunchmoney:p1', 'lunchmoney:t6', 'lunchmoney:tFx']);
    expect(plan.skipped).toEqual({ imported: 3, pending: 1, removed: 1, unmapped: 1, cutoff: 1, 'bad-split': 1 });
    expect(a1).toMatchObject({ key: 'lunchmoney|asset:1', cutoff: '2025-01-10', firstDate: '2024-06-05', lastDate: '2024-08-06', pastCutoffAlreadyImported: 1 });
    expect(a1.add[0]).toEqual({
      date: '2024-06-05', amount: -1000, payeeName: 'Example Payee', importedPayee: 'EXAMPLE PAYEE 1', notes: null, categoryId: 'c-groc', cleared: true, importedId: 'lunchmoney:t1',
    });
  });

  it('records imports per budget', async () => {
    const plan = await buildImportPlan(setup(), fakeActual({ accounts, budgetId: 'budget-2' }), 'budget-2', categoryIds);
    expect(plan.accounts.find((a) => a.actualAccountId === 'a1')!.add.map((t) => t.importedId)).toContain('lunchmoney:tRec');
  });

  it('turns a split into one transaction with subtransactions', async () => {
    const plan = await buildImportPlan(setup(), fakeActual({ accounts }), 'budget-1', categoryIds);
    const split = plan.accounts[0].add.find((t) => t.importedId === 'lunchmoney:p1')!;
    expect(split.amount).toBe(-10000);
    expect(split.subtransactions).toEqual([{ amount: -6000, categoryId: 'c-groc', notes: null }, { amount: -4000, categoryId: 'c-coffee', notes: 'snacks' }]);
  });

  it('reports a split whose children do not sum to the parent', async () => {
    const plan = await buildImportPlan(setup(), fakeActual({ accounts }), 'budget-1', categoryIds);
    expect(plan.errors).toEqual([{ source: 'lunchmoney', sourceId: 'p2', message: 'Split children sum to -10.00 USD, the parent is -12.00 USD; not imported' }]);
  });

  it('renders tags into notes and uses base amounts for other currencies', async () => {
    const plan = await buildImportPlan(setup(), fakeActual({ accounts }), 'budget-1', categoryIds);
    const add = plan.accounts.flatMap((a) => a.add);
    expect(add.find((t) => t.importedId === 'lunchmoney:t6')).toMatchObject({ notes: 'flat white #coffee #with-friends', cleared: false });
    expect(add.find((t) => t.importedId === 'lunchmoney:tFx')).toMatchObject({ amount: -2180, notes: 'Paris (original -20.00 EUR)' });
    expect(add.find((t) => t.importedId === 'lunchmoney:tEur')).toMatchObject({ amount: -2173, notes: '(original -20.00 EUR)' });
    expect(plan.tags).toEqual(['coffee', 'with-friends']);
  });
});
