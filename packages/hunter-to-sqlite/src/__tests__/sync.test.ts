import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readServiceCosts } from '@boundarylabs/service-cost-tables';
import { FakeResponse, fakeVendor } from '@boundarylabs/service-cost-tables/testing';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import hunter from '../index.ts';

const SYNTHETIC = JSON.parse(readFileSync(join(import.meta.dirname, '../../synthetic-data/account.json'), 'utf8'));
const TOKEN = 'made-up-hunter-key';
const withData = (over: object) => ({ data: { ...SYNTHETIC.data, ...over } });

function sync(db: Database.Database, answer: unknown = SYNTHETIC, at = '2026-12-21T13:10:00Z') {
  const vendor = fakeVendor(() => answer);
  const result = hunter.sync({ db, credentials: { token: TOKEN }, options: {}, log: () => {}, fetch: vendor.fetch, now: () => new Date(at) });
  return Object.assign(result, { requests: vendor.requests });
}
const allowances = (db: Database.Database) => db.prepare('SELECT name, plan, used, available, resets_on FROM service_allowances ORDER BY name').all();

describe('hunter sync', () => {
  it('writes the credits and the plan price, from one request', async () => {
    const db = new Database(':memory:');
    const run = sync(db);
    expect((await run).gaps).toEqual([]);
    expect(allowances(db)).toEqual([{ name: 'credits', plan: 'Free', used: 31.5, available: 50, resets_on: '2027-01-08' }]);
    expect(readServiceCosts(db)).toMatchObject([{ month: '2026-12', part: 'plan', amount: '0.00', currency: 'USD', moneySource: 'estimated', partial: false }]);
    expect(run.requests.map((r) => [r.method, r.url.href, r.headers.get('x-api-key')])).toEqual([['GET', 'https://api.hunter.io/v2/account', TOKEN]]);
  });

  it('prices a paid plan', async () => {
    const db = new Database(':memory:');
    await sync(db, withData({ plan_name: 'Starter' }));
    expect(readServiceCosts(db)[0].amount).toBe('49.00');
  });

  it('keeps the dearest plan of a month and finishes it from the next', async () => {
    const db = new Database(':memory:');
    await sync(db, withData({ plan_name: 'Starter' }), '2026-12-28T13:10:00Z');
    await sync(db, SYNTHETIC, '2026-12-30T13:10:00Z');
    await sync(db, SYNTHETIC, '2027-01-02T13:10:00Z');
    expect(readServiceCosts(db).map((r) => [r.month, r.amount, r.through, r.readAt.slice(0, 10)])).toEqual([
      ['2026-12', '49.00', '2026-12-31', '2026-12-30'], ['2027-01', '0.00', '2027-01-01', '2027-01-02'],
    ]);
  });

  it('writes no amount for an unknown plan, dropping an earlier price, and says so', async () => {
    const db = new Database(':memory:');
    await sync(db, withData({ plan_name: 'Starter' }));
    for (const plan_name of ['Enterprise', 'constructor']) {
      const { gaps, accounts } = await sync(db, withData({ plan_name }));
      expect(gaps![0].message).toBe("Hunter's plan isn't one with a published price we know, so its cost isn't shown.");
      expect(accounts[0].monthToDate).toBeNull();
      expect(readServiceCosts(db)).toEqual([]);
      expect(allowances(db)).toMatchObject([{ plan: plan_name }]);
    }
  });

  it('writes separate quotas when there is no pool of credits', async () => {
    const db = new Database(':memory:');
    const { searches, verifications } = SYNTHETIC.data.requests;
    await sync(db, withData({ requests: { searches, verifications } }));
    expect(allowances(db)).toMatchObject([{ name: 'searches', used: 31 }, { name: 'verifications', used: 63 }]);
  });

  it('stores nothing that identifies the holder', async () => {
    const db = new Database(':memory:');
    await sync(db);
    const dump = db.serialize().toString('latin1') + JSON.stringify(await sync(db));
    for (const s of ['Ada', 'Lovelace', 'example.com', '4242', TOKEN]) expect(dump).not.toContain(s);
  });

  it('fails without touching rows', async () => {
    const db = new Database(':memory:');
    await sync(db);
    const before = [readServiceCosts(db), allowances(db)];
    await expect(sync(db, withData({ plan_name: null }))).rejects.toThrow("Hunter's answer has no plan name.");
    await expect(sync(db, withData({ requests: null }))).rejects.toThrow("Hunter's answer has no credit figures.");
    await expect(sync(db, new FakeResponse(429, 'ada.lovelace@example.com'))).rejects.toThrow('Hunter returned HTTP 429.');
    expect([readServiceCosts(db), allowances(db)]).toEqual(before);
  });
});
