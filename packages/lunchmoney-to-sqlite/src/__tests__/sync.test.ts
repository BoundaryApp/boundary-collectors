import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readCursor } from '@boundarylabs/sqlite-source';
import { fakeApi } from '@boundarylabs/sqlite-source/testing';
import { applyFinanceSchema, readFinTransactions } from '@boundarylabs/finance-tables';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import lunchmoney from '../index.ts';
import { transactionsPath } from '../client.ts';

const DIR = join(import.meta.dirname, '../../synthetic-data');
const data = (name: string) => JSON.parse(readFileSync(join(DIR, name), 'utf8'));
const TOKEN = 'synthetic-token-do-not-log';
const CURSOR = { source: 'lunchmoney', account: 'lunchmoney:9001', key: 'transactions' };

function routes(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    '/v1/me': data('me.json'),
    '/v1/assets': data('assets.json'),
    '/v1/plaid_accounts': data('plaid_accounts.json'),
    '/v1/categories': data('categories.json'),
    '/v1/tags': data('tags.json'),
    '/v1/recurring_items': data('recurring_items.json'),
    '/v1/transactions/1002': data('transaction-1002.json'),
    [transactionsPath('2025-01', 0)]: data('transactions-2025-01.json'),
    [transactionsPath('2025-02', 0)]: data('transactions-2025-02.json'),
    ...over,
  };
}

function setup() {
  const db = new Database(':memory:');
  applyFinanceSchema(db);
  return db;
}

const sync = (db: Database.Database, r: Record<string, unknown>, at = '2025-02-15T12:00:00Z', full = false) =>
  lunchmoney.sync({ db, credentials: { token: TOKEN }, options: { since: '2025-01', full }, log: () => {}, fetch: fakeApi(r).fetch, now: () => new Date(at) });

const count = (db: Database.Database, sql: string) => db.prepare(sql).pluck().get() as number;
const txn = (db: Database.Database, id: string) => readFinTransactions(db).find((t) => t.sourceId === id)!;

describe('lunchmoney sync', () => {
  it('stores accounts, categories, recurring items, balances and every transaction on the first sync', async () => {
    const db = setup();
    const result = await sync(db, routes());
    expect(result).toEqual({ accounts: [{ account: 'lunchmoney:9001', displayName: 'Ada Example' }], gaps: [] });
    expect(count(db, 'SELECT count(*) FROM fin_accounts')).toBe(5);
    expect(count(db, 'SELECT count(*) FROM fin_categories')).toBe(3);
    expect(count(db, 'SELECT count(*) FROM fin_recurring')).toBe(2);
    expect(count(db, 'SELECT count(*) FROM fin_balances')).toBe(4);
    const ids = readFinTransactions(db).map((t) => t.sourceId).sort();
    expect(ids).toEqual(['1001', '1002', '1003', '1004', '1011', '1012', '1020', '1021', '1022', '1023', '1024', '1030', '1031']);
    expect(txn(db, '1002')).toMatchObject({ amount: -10000, parentSourceId: null });
    expect(txn(db, '1004').parentSourceId).toBe('1002');
    expect(txn(db, '1011')).toMatchObject({ groupSourceId: '1010', accountSourceId: 'plaid:201', amount: -4500 });
    expect(txn(db, '1012')).toMatchObject({ groupSourceId: '1010', amount: 1500, date: '2025-01-16' });
    expect(txn(db, '1020').status).toBe('pending');
    expect(readCursor(db, CURSOR)).toBe('2025-02');
    expect(count(db, "SELECT count(*) FROM lunchmoney_raw WHERE kind = 'transaction' AND remote_id = '1010'")).toBe(1);
  });

  it('appends no raw rows when nothing changed', async () => {
    const db = setup();
    await sync(db, routes());
    const before = count(db, 'SELECT count(*) FROM lunchmoney_raw');
    await sync(db, routes(), '2025-02-16T12:00:00Z');
    expect(count(db, 'SELECT count(*) FROM lunchmoney_raw')).toBe(before);
  });

  it('keeps a new raw version and updates the row when a transaction changes', async () => {
    const db = setup();
    await sync(db, routes());
    const jan = data('transactions-2025-01.json');
    jan.transactions[0].notes = 'weekly shop';
    await sync(db, routes({ [transactionsPath('2025-01', 0)]: jan }), '2025-02-16T12:00:00Z');
    expect(count(db, "SELECT count(*) FROM lunchmoney_raw WHERE kind = 'transaction' AND remote_id = '1001'")).toBe(2);
    expect(txn(db, '1001').notes).toBe('weekly shop');
  });

  it('marks a transaction removed when its month no longer returns it', async () => {
    const db = setup();
    await sync(db, routes());
    const jan = data('transactions-2025-01.json');
    jan.transactions = jan.transactions.filter((t: { id: number }) => t.id !== 1021);
    await sync(db, routes({ [transactionsPath('2025-01', 0)]: jan }), '2025-02-16T12:00:00Z');
    expect(txn(db, '1021').removedAt).toBe('2025-02-16T12:00:00.000Z');
    expect(txn(db, '1001').removedAt).toBeNull();
    expect(txn(db, '1031').removedAt).toBeNull();
  });

  it('pages until has_more is false', async () => {
    const db = setup();
    const feb = data('transactions-2025-02.json');
    const r = routes({
      [transactionsPath('2025-02', 0)]: { transactions: [feb.transactions[0]], has_more: true },
      [transactionsPath('2025-02', 1)]: { transactions: [feb.transactions[1]], has_more: false },
    });
    await sync(db, r);
    expect(txn(db, '1031')).toBeDefined();
  });

  it('reports a failing month as a gap, keeps going, and leaves the cursor before it', async () => {
    const db = setup();
    const result = await sync(db, routes({ [transactionsPath('2025-01', 0)]: { status: 429 } }));
    expect(result.gaps).toHaveLength(1);
    expect(result.gaps![0].message).toBe('Lunch Money transactions for 2025-01 failed: Lunch Money returned HTTP 429');
    expect(txn(db, '1030')).toBeDefined();
    expect(readCursor(db, CURSOR)).toBeNull();
    expect(JSON.stringify(result)).not.toContain(TOKEN);
    // The next sync retries January.
    await sync(db, routes(), '2025-02-16T12:00:00Z');
    expect(txn(db, '1001')).toBeDefined();
    expect(readCursor(db, CURSOR)).toBe('2025-02');
  });

  it('refetches only the 60-day window once the cursor is set', async () => {
    const db = setup();
    await sync(db, routes());
    const api = fakeApi(routes());
    await lunchmoney.sync({ db, credentials: { token: TOKEN }, options: { since: '2024-06', full: false }, log: () => {}, fetch: api.fetch, now: () => new Date('2025-02-16T12:00:00Z') });
    const months = api.calls.filter((c) => c.startsWith('/v1/transactions?')).map((c) => new URLSearchParams(c.split('?')[1]).get('start_date'));
    expect(months).toEqual(['2024-12-01', '2025-01-01', '2025-02-01']);
  });

  it('keeps the raw objects and the other rows when one transaction cannot be mapped', async () => {
    const db = setup();
    const jan = data('transactions-2025-01.json');
    jan.transactions[0].amount = '-54.2150';
    const result = await sync(db, routes({ [transactionsPath('2025-01', 0)]: jan }));
    expect(result.gaps!.map((g) => g.message)).toEqual(['Lunch Money transaction 1001 (2025-01) not stored: -54.2150 has more decimals than USD allows']);
    expect(count(db, "SELECT count(*) FROM lunchmoney_raw WHERE remote_id = '1001'")).toBe(1);
    expect(readFinTransactions(db).find((t) => t.sourceId === '1001')).toBeUndefined();
    expect(txn(db, '1021')).toBeDefined();
    expect(readCursor(db, CURSOR)).toBe('2025-02');
  });

  it('keeps an account balance it cannot convert out of fin_balances, as a gap', async () => {
    const db = setup();
    const assets = data('assets.json');
    assets.assets[0].balance = '85.12345';
    const result = await sync(db, routes({ '/v1/assets': assets }));
    expect(result.gaps!.map((g) => g.message)).toEqual(['Lunch Money balance of asset:101 not stored: 85.12345 has more decimals than USD allows']);
    expect(count(db, 'SELECT count(*) FROM fin_balances')).toBe(3);
    expect(count(db, "SELECT count(*) FROM lunchmoney_raw WHERE kind = 'asset' AND remote_id = '101'")).toBe(1);
  });

  it('does not mark a group member removed when its group was outside the fetched months', async () => {
    const db = setup();
    await sync(db, routes());
    db.prepare("UPDATE fin_transactions SET date = '2025-02-03' WHERE source_id = '1012'").run();
    await lunchmoney.sync({ db, credentials: { token: TOKEN }, options: { since: '2025-02', full: true }, log: () => {}, fetch: fakeApi(routes()).fetch, now: () => new Date('2025-02-16T12:00:00Z') });
    expect(txn(db, '1012').removedAt).toBeNull();
  });

  it('never puts the token in an error', async () => {
    const db = setup();
    await expect(sync(db, routes({ '/v1/me': { status: 401 } }))).rejects.toThrow('Lunch Money returned HTTP 401');
    await sync(db, routes({ '/v1/me': { status: 401 } })).catch((e: Error) => expect(e.message).not.toContain(TOKEN));
  });
});
