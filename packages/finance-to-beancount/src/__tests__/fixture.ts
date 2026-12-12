import { applyFinanceSchema, insertFinBalance, upsertFinAccount, upsertFinCategory, upsertFinTransaction } from '@boundarylabs/finance-tables';
import type { FinAccount, FinCategory, FinTransaction } from '@boundarylabs/finance-tables';
import Database from 'better-sqlite3';

/** Synthetic finance tables: made-up names, one source. */
export const NOW = new Date('2025-02-15T12:00:00Z');

const acct = (sourceId: string, name: string, institution: string | null, over: Partial<FinAccount> = {}): FinAccount => ({
  source: 'lunchmoney', sourceId, account: 'lunchmoney:9001', name, institution, kind: 'asset', subtype: null, currency: 'USD',
  mask: null, openedOn: null, closedOn: null, excludedFromTotals: false, extra: {}, ...over,
});
const cat = (sourceId: string, name: string, groupName: string | null, isIncome = false): FinCategory => ({
  source: 'lunchmoney', sourceId, name, groupName, isIncome, archived: false, extra: {},
});
export const tx = (sourceId: string, over: Partial<FinTransaction>): FinTransaction => ({
  source: 'lunchmoney', sourceId, accountSourceId: 'asset:1', date: '2025-01-01', amount: 0, currency: 'USD', baseAmount: null,
  baseCurrency: null, payee: 'Example Payee', originalPayee: null, notes: null, categorySourceId: null, status: 'cleared',
  parentSourceId: null, groupSourceId: null, tags: [], extra: {}, ...over,
});

export function fixtureDb(): Database.Database {
  const db = new Database(':memory:');
  applyFinanceSchema(db);
  for (const a of [
    acct('asset:1', 'Everyday Checking', 'Example Credit Union', { openedOn: '2024-01-02' }),
    acct('asset:2', 'Rewards Card', 'Example Bank', { kind: 'liability' }),
    acct('asset:3', 'Old Savings', 'Example Bank', { closedOn: '2024-12-31' }),
    acct('none', 'No account', null),
  ]) upsertFinAccount(db, a, NOW);
  for (const c of [cat('10', 'Groceries', 'Food'), cat('11', 'Coffee Shops', 'Food'), cat('12', 'Salary', null, true)]) upsertFinCategory(db, c, NOW);
  for (const t of [
    tx('t1', { date: '2024-12-20', amount: -5421, payee: 'Example Grocer', originalPayee: 'EXAMPLE GROCER #12', categorySourceId: '10' }),
    tx('t0', { date: '2024-06-01', amount: -1000, accountSourceId: 'asset:3', payee: 'Example "Quoted" Payee', notes: 'line one\nline two' }),
    tx('p1', { date: '2025-01-08', amount: -10000, payee: 'Example Warehouse' }),
    tx('c1', { date: '2025-01-08', amount: -6000, parentSourceId: 'p1', categorySourceId: '10' }),
    tx('c2', { date: '2025-01-08', amount: -4000, parentSourceId: 'p1', categorySourceId: '11' }),
    tx('g1', { date: '2025-01-15', amount: -4500, payee: 'Example Bistro', groupSourceId: '1010', categorySourceId: '10' }),
    tx('g2', { date: '2025-01-16', amount: 1500, payee: 'Friend repayment', groupSourceId: '1010', categorySourceId: '10' }),
    tx('t2', { date: '2025-01-28', amount: -999, status: 'pending', payee: 'Example Pharmacy' }),
    tx('t3', { date: '2025-01-29', amount: -777, payee: 'Removed Payee' }),
    tx('t4', { date: '2025-01-20', amount: -500, accountSourceId: 'asset:2', payee: 'Example Parking', status: 'uncleared' }),
    tx('t5', { date: '2025-01-22', amount: -2000, currency: 'EUR', baseAmount: -2173, baseCurrency: 'USD', payee: 'Example Boulangerie', categorySourceId: '10' }),
    tx('t6', { date: '2025-01-10', amount: -450, accountSourceId: 'asset:2', payee: 'Example Cafe', categorySourceId: '11', tags: ['coffee', 'with friends'] }),
    tx('t7', { date: '2025-02-01', amount: 250000, payee: 'Example Employer', categorySourceId: '12' }),
  ]) upsertFinTransaction(db, t, NOW);
  db.prepare("UPDATE fin_transactions SET removed_at = ? WHERE source_id = 't3'").run(NOW.toISOString());
  insertFinBalance(db, { source: 'lunchmoney', accountSourceId: 'asset:2', asOf: NOW.toISOString(), balance: -50000, currency: 'USD' });
  return db;
}
