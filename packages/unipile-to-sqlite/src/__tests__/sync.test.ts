import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readServiceCosts } from '@boundarylabs/service-cost-tables';
import { FakeResponse, fakeVendor } from '@boundarylabs/service-cost-tables/testing';
import type { FakeRequest } from '@boundarylabs/service-cost-tables/testing';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import unipile, { credentialsFrom, monthlyPrice } from '../index.ts';

const SYNTHETIC = JSON.parse(readFileSync(join(import.meta.dirname, '../../synthetic-data/accounts.json'), 'utf8'));
const TOKEN = 'made-up-unipile-key';
const URL_ = 'https://api.unipile.com/v2/accounts/';

/** `count` synthetic accounts, 20 a page as Unipile's default. */
const accounts = (count: number) => (req: FakeRequest) => {
  const offset = Number(req.url.searchParams.get('offset') ?? 0);
  const data = Array.from({ length: Math.min(20, count - offset) }, (_, i) => ({ ...SYNTHETIC.data[0], id: `acc_${offset + i}` }));
  return { object: 'Accounts', data, has_more: offset + data.length < count };
};

function sync(db: Database.Database, at = '2026-12-21T13:10:00Z', answer: (r: FakeRequest) => unknown = () => SYNTHETIC) {
  const vendor = fakeVendor(answer);
  const result = unipile.sync({ db, credentials: { token: TOKEN, accountsUrl: URL_ }, options: {}, log: () => {}, fetch: vendor.fetch, now: () => new Date(at) });
  return Object.assign(result, { requests: vendor.requests });
}
const counts = (db: Database.Database) => db.prepare('SELECT day, name, value FROM service_counts ORDER BY day').all();

describe('unipile sync', () => {
  it("writes today's count and the minimum price", async () => {
    const db = new Database(':memory:');
    const run = sync(db);
    await run;
    expect(counts(db)).toEqual([{ day: '2026-12-21', name: 'accounts', value: 3 }]);
    expect(readServiceCosts(db)).toMatchObject([{ month: '2026-12', part: 'accounts', amount: '55.00', currency: 'USD', moneySource: 'estimated', partial: false }]);
    expect(run.requests.map((r) => [r.method, r.url.href, r.headers.get('x-api-key')])).toEqual([['GET', URL_, TOKEN]]);
  });

  it('counts every page and nothing but the list', async () => {
    const db = new Database(':memory:');
    const run = sync(db, undefined, accounts(45));
    await run;
    expect(counts(db)).toMatchObject([{ value: 45 }]);
    expect(run.requests.map((r) => r.url.href)).toEqual([URL_, `${URL_}?offset=20`, `${URL_}?offset=40`]);
    expect(run.requests.every((r) => r.method === 'GET')).toBe(true);
  });

  it("prices the month's highest count, starting again each month", async () => {
    const db = new Database(':memory:');
    await sync(db, '2026-12-10T13:10:00Z', accounts(12));
    await sync(db, '2026-12-11T13:10:00Z', accounts(8));
    expect(readServiceCosts(db)[0].amount).toBe('66.00');
    await sync(db, '2027-01-01T13:10:00Z', accounts(8));
    expect(readServiceCosts(db).map((r) => [r.month, r.amount, r.through])).toEqual([['2026-12', '66.00', '2026-12-31'], ['2027-01', '55.00', null]]);
  });

  it('stores nothing that identifies an account', async () => {
    const db = new Database(':memory:');
    await sync(db);
    const dump = db.serialize().toString('latin1') + JSON.stringify(await sync(db));
    for (const s of ['Ada', 'Hopper', '555-0100', 'acc_', 'app_', 'linkedin', TOKEN]) expect(dump).not.toContain(s);
  });

  it('fails without touching rows', async () => {
    const db = new Database(':memory:');
    await sync(db);
    const before = [readServiceCosts(db), counts(db)];
    const bad: [unknown, string][] = [
      [{ data: [] }, "Unipile's answer has no list of accounts."],
      [{ data: [], has_more: true }, "Unipile's answer has an empty page before the last."],
      [{ data: [{ name: 'Ada' }], has_more: false }, "Unipile's answer has an account without an id."],
      [new FakeResponse(403, 'Ada'), 'Unipile refused the key (HTTP 403).'],
    ];
    for (const [answer, message] of bad) await expect(sync(db, '2026-12-22T13:10:00Z', () => answer)).rejects.toThrow(message);
    expect([readServiceCosts(db), counts(db)]).toEqual(before);
  });
});

it('prices by the published tiers', () => {
  expect([0, 1, 10, 11, 50, 51, 200, 201, 1000, 1001, 5000, 5001].map(monthlyPrice)).toEqual([
    '55.00', '55.00', '55.00', '60.50', '275.00', '255.00', '1000.00', '904.50', '4500.00', '4004.00', '20000.00', '17503.50',
  ]);
});

it('takes the API address with or without /v2, over https only', () => {
  const url = (address: string) => credentialsFrom({ UNIPILE_API_KEY: TOKEN, UNIPILE_API_URL: address }).accountsUrl;
  for (const a of ['https://api.unipile.com', 'https://api.unipile.com/', 'https://api.unipile.com/v2', 'https://api.unipile.com/v2/']) expect(url(a)).toBe(URL_);
  for (const a of ['http://api.unipile.com', 'api.unipile.com']) expect(() => url(a)).toThrow(/^UNIPILE_API_URL must be an https address/);
  expect(() => credentialsFrom({ UNIPILE_API_KEY: TOKEN })).toThrow('Set UNIPILE_API_URL.');
});
