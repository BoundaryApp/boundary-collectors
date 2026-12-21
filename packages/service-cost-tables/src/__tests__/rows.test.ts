import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import { applyServiceCostSchema, monthState, peakCount, readServiceCosts, recordPeakCount, replaceAllowances, replaceMonthCosts, serviceAccount } from '../index.ts';
import type { CostPart } from '../index.ts';

const NOW = new Date('2026-12-21T13:10:00Z');
const KEY = { source: 'twilio', account: 'twilio:a' };
const part = (name: string, amount: string, over: Partial<CostPart> = {}): CostPart => ({ part: name, currency: 'USD', amount, moneySource: 'billed', ...over });

function setup() {
  const db = new Database(':memory:');
  applyServiceCostSchema(db);
  applyServiceCostSchema(db);
  return db;
}

it('creates the tables and records the schema version', () => {
  const db = setup();
  expect(db.prepare("SELECT value FROM meta WHERE key = 'service_cost_schema_version'").pluck().get()).toBe('1');
  const cols = (t: string) => (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
  expect(cols('service_costs')).toEqual(['source', 'account', 'month', 'part', 'currency', 'amount', 'money_source', 'partial', 'through', 'read_at']);
  expect(cols('service_allowances')).toEqual(['source', 'account', 'name', 'plan', 'used', 'available', 'resets_on', 'read_at']);
  expect(cols('service_counts')).toEqual(['source', 'account', 'day', 'name', 'value', 'read_at']);
});

it('replaces a month without touching another month, account or source', () => {
  const db = setup();
  const month = (over: object, parts: CostPart[]) => replaceMonthCosts(db, { ...KEY, month: '2026-12', partial: false, through: '2026-12-20', ...over, parts }, NOW);
  month({}, [part('numbers', '1.15'), part('calls', '2.00')]);
  month({ month: '2026-11' }, [part('numbers', '1.15')]);
  month({ account: 'twilio:b' }, [part('numbers', '3.45')]);
  month({ source: 'vapi' }, [part('calls', '9.00')]);
  month({}, [part('numbers', '1.20')]);
  expect(readServiceCosts(db).map((r) => [r.source, r.account, r.month, r.part, r.amount])).toEqual([
    ['twilio', 'twilio:a', '2026-11', 'numbers', '1.15'],
    ['twilio', 'twilio:a', '2026-12', 'numbers', '1.20'],
    ['twilio', 'twilio:b', '2026-12', 'numbers', '3.45'],
    ['vapi', 'twilio:a', '2026-12', 'calls', '9.00'],
  ]);
});

it('says whether a month is covered to its end', () => {
  const db = setup();
  expect(monthState(db, KEY, '2026-11')).toBe('missing');
  replaceMonthCosts(db, { ...KEY, month: '2026-11', partial: false, through: '2026-11-29', parts: [part('calls', '1.00')] }, NOW);
  expect(monthState(db, KEY, '2026-11')).toBe('open');
  replaceMonthCosts(db, { ...KEY, month: '2026-11', partial: false, through: '2026-11-30', parts: [part('calls', '1.00')] }, NOW);
  expect(monthState(db, KEY, '2026-11')).toBe('complete');
});

it('keeps the highest count of a day and of a month', () => {
  const db = setup();
  expect(peakCount(db, KEY, 'accounts', '2026-12')).toBeNull();
  recordPeakCount(db, KEY, { day: '2026-12-20', name: 'accounts', value: 12 }, NOW);
  recordPeakCount(db, KEY, { day: '2026-12-20', name: 'accounts', value: 9 }, NOW);
  recordPeakCount(db, KEY, { day: '2026-12-21', name: 'accounts', value: 10 }, NOW);
  recordPeakCount(db, KEY, { day: '2026-11-30', name: 'accounts', value: 40 }, NOW);
  expect(peakCount(db, KEY, 'accounts', '2026-12')).toBe(12);
});

it('replaces allowances', () => {
  const db = setup();
  replaceAllowances(db, KEY, [{ name: 'searches', plan: 'Free', used: 1, available: 25, resetsOn: null }], NOW);
  replaceAllowances(db, KEY, [{ name: 'credits', plan: 'Free', used: 31.5, available: 50, resetsOn: '2027-01-08' }], NOW);
  expect(db.prepare('SELECT name, used, resets_on FROM service_allowances').all()).toEqual([{ name: 'credits', used: 31.5, resets_on: '2027-01-08' }]);
});

it('sums a month by currency and money source for the sync result', () => {
  const db = setup();
  expect(serviceAccount(db, KEY, 'Twilio', '2026-12').monthToDate).toBeNull();
  replaceMonthCosts(db, { ...KEY, month: '2026-12', partial: true, through: null, parts: [
    part('a', '0.10'), part('b', '0.20'), part('fee', '1.00', { moneySource: 'estimated' }), part('c', '5.00', { currency: 'EUR' }),
  ] }, NOW);
  expect(serviceAccount(db, KEY, 'Twilio', '2026-12')).toEqual({
    account: 'twilio:a', displayName: 'Twilio', provider: 'twilio', month: '2026-12', partial: true,
    monthToDate: [{ currency: 'USD', amount: 0.3, source: 'billed' }, { currency: 'EUR', amount: 5, source: 'billed' }, { currency: 'USD', amount: 1, source: 'estimated' }],
  });
});
