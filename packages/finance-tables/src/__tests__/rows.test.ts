import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applyFinanceSchema, latestBalances, insertFinBalance, markRemoved, readFinTransactions, upsertFinTransaction } from '../index.ts';
import type { FinTransaction } from '../index.ts';

const txn = (over: Partial<FinTransaction> = {}): FinTransaction => ({
  source: 'lunchmoney', sourceId: 't1', accountSourceId: 'asset:1', date: '2025-01-10', amount: -1234, currency: 'USD',
  baseAmount: null, baseCurrency: null, payee: 'Example Grocer', originalPayee: null, notes: null, categorySourceId: null,
  status: 'cleared', parentSourceId: null, groupSourceId: null, tags: [], extra: {}, ...over,
});

const at = (d: string) => new Date(`${d}T00:00:00Z`);

function setup() {
  const db = new Database(':memory:');
  applyFinanceSchema(db);
  return db;
}
const updatedAt = (db: Database.Database, id: string) =>
  db.prepare('SELECT updated_at FROM fin_transactions WHERE source_id = ?').pluck().get(id);
const removedAt = (db: Database.Database, id: string) =>
  db.prepare('SELECT removed_at FROM fin_transactions WHERE source_id = ?').pluck().get(id);

describe('upsertFinTransaction', () => {
  it('leaves updated_at alone for an identical row and moves it on a change', () => {
    const db = setup();
    upsertFinTransaction(db, txn(), at('2025-02-01'));
    upsertFinTransaction(db, txn(), at('2025-02-02'));
    expect(updatedAt(db, 't1')).toBe('2025-02-01T00:00:00.000Z');
    upsertFinTransaction(db, txn({ notes: 'lunch' }), at('2025-02-03'));
    expect(updatedAt(db, 't1')).toBe('2025-02-03T00:00:00.000Z');
    const [row] = readFinTransactions(db, {});
    expect(row).toMatchObject({ notes: 'lunch', tags: [], extra: {}, firstSeenAt: '2025-02-01T00:00:00.000Z', removedAt: null });
  });
});

describe('markRemoved', () => {
  it('marks rows in scope missing from keep, and an upsert clears it', () => {
    const db = setup();
    upsertFinTransaction(db, txn({ sourceId: 't1', date: '2025-01-05' }), at('2025-02-01'));
    upsertFinTransaction(db, txn({ sourceId: 't2', date: '2025-01-20' }), at('2025-02-01'));
    upsertFinTransaction(db, txn({ sourceId: 't3', date: '2025-02-02' }), at('2025-02-01'));
    const n = markRemoved(db, { source: 'lunchmoney', table: 'fin_transactions', keep: ['t1'], scope: { dateFrom: '2025-01-01', dateTo: '2025-01-31' } }, at('2025-02-05'));
    expect(n).toBe(1);
    expect(removedAt(db, 't1')).toBeNull();
    expect(removedAt(db, 't2')).toBe('2025-02-05T00:00:00.000Z');
    expect(removedAt(db, 't3')).toBeNull();
    expect(markRemoved(db, { source: 'lunchmoney', table: 'fin_transactions', keep: ['t1'], scope: { dateFrom: '2025-01-01', dateTo: '2025-01-31' } }, at('2025-02-06'))).toBe(0);
    upsertFinTransaction(db, txn({ sourceId: 't2', date: '2025-01-20' }), at('2025-02-07'));
    expect(removedAt(db, 't2')).toBeNull();
  });
});

describe('latestBalances', () => {
  it('returns one row per account, the latest', () => {
    const db = setup();
    insertFinBalance(db, { source: 'lunchmoney', accountSourceId: 'asset:1', asOf: '2025-01-01T00:00:00.000Z', balance: 100, currency: 'USD' });
    insertFinBalance(db, { source: 'lunchmoney', accountSourceId: 'asset:1', asOf: '2025-02-01T00:00:00.000Z', balance: 200, currency: 'USD' });
    insertFinBalance(db, { source: 'lunchmoney', accountSourceId: 'asset:2', asOf: '2025-01-01T00:00:00.000Z', balance: -50000, currency: 'USD' });
    expect(latestBalances(db).map((b) => [b.accountSourceId, b.balance])).toEqual([['asset:1', 200], ['asset:2', -50000]]);
  });
});
