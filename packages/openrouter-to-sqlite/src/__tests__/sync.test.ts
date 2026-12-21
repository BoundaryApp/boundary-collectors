import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readServiceCosts } from '@boundarylabs/service-cost-tables';
import { FakeResponse, fakeVendor } from '@boundarylabs/service-cost-tables/testing';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import openrouter from '../index.ts';

const SYNTHETIC = JSON.parse(readFileSync(join(import.meta.dirname, '../../synthetic-data/key.json'), 'utf8'));
const TOKEN = 'made-up-openrouter-key';

const usage = (total: number, month: number) => ({ data: { ...SYNTHETIC.data, usage: total, usage_monthly: month } });

function sync(db: Database.Database, at: string, answer: unknown = SYNTHETIC) {
  const vendor = fakeVendor(() => answer);
  const result = openrouter.sync({ db, credentials: { token: TOKEN }, options: {}, log: () => {}, fetch: vendor.fetch, now: () => new Date(at) });
  return Object.assign(result, { requests: vendor.requests });
}
const rows = (db: Database.Database) => readServiceCosts(db).map((r) => [r.month, r.part, r.amount, r.moneySource, r.through]);

describe('openrouter sync', () => {
  it('writes the month so far and an estimated purchase fee', async () => {
    const db = new Database(':memory:');
    const run = sync(db, '2026-12-21T13:10:00Z');
    expect(await run).toMatchObject({ accounts: [{ provider: 'openrouter', month: '2026-12', partial: false }], gaps: [] });
    expect(rows(db)).toEqual([
      ['2026-12', 'fee', '1.012', 'estimated', '2026-12-20'],
      ['2026-12', 'usage', '18.40', 'billed', '2026-12-20'],
    ]);
    expect(run.requests.map((r) => [r.method, r.url.href, r.headers.get('authorization')])).toEqual([['GET', 'https://openrouter.ai/api/v1/key', `Bearer ${TOKEN}`]]);
  });

  it('closes a month exactly from the first reading of the next', async () => {
    const db = new Database(':memory:');
    await sync(db, '2026-12-31T13:10:00Z', usage(130.1, 30.1));
    // 2.35 more was spent on the 31st, then 0.40 in January.
    await sync(db, '2027-01-01T13:10:00Z', usage(132.85, 0.4));
    expect(rows(db)).toEqual([
      ['2026-12', 'fee', '1.78475', 'estimated', '2026-12-31'],
      ['2026-12', 'usage', '32.45', 'billed', '2026-12-31'],
      ['2027-01', 'fee', '0.022', 'estimated', null],
      ['2027-01', 'usage', '0.40', 'billed', null],
    ]);
  });

  it('takes late charges through the 5th and then leaves a closed month alone', async () => {
    const db = new Database(':memory:');
    const december = () => readServiceCosts(db, { month: '2026-12' }).find((r) => r.part === 'usage')!.amount;
    await sync(db, '2026-12-31T13:10:00Z', usage(130, 30));
    await sync(db, '2027-01-01T13:10:00Z', usage(131, 1));
    expect(december()).toBe('30.00');
    await sync(db, '2027-01-05T13:10:00Z', usage(133, 2.5));
    expect(december()).toBe('30.50');
    await sync(db, '2027-01-06T13:10:00Z', usage(134, 3));
    expect(december()).toBe('30.50');
  });

  it('closes a month after the 5th when no sync ran before then', async () => {
    const db = new Database(':memory:');
    await sync(db, '2026-12-20T13:10:00Z', usage(120, 20));
    await sync(db, '2027-01-20T13:10:00Z', usage(140, 5));
    expect(rows(db)[1]).toEqual(['2026-12', 'usage', '35.00', 'billed', '2026-12-31']);
  });

  it('says so when a whole month went unread', async () => {
    const db = new Database(':memory:');
    await sync(db, '2026-11-20T13:10:00Z', usage(100, 10));
    const { gaps } = await sync(db, '2027-01-02T13:10:00Z', usage(150, 1));
    expect(gaps).toEqual([{ message: "OpenRouter wasn't read in December 2026, so that month has no figure and November 2026 stops at its last reading." }]);
    expect(readServiceCosts(db, { month: '2026-12' })).toEqual([]);
  });

  it('keeps the last reading while the monthly figure has not started again', async () => {
    const db = new Database(':memory:');
    const december = () => rows(db).find((r) => r[0] === '2026-12' && r[1] === 'usage');
    await sync(db, '2026-12-31T13:10:00Z', usage(130, 30));
    const { gaps } = await sync(db, '2027-01-01T13:10:00Z', usage(131, 31));
    expect(gaps).toEqual([{ message: "OpenRouter's figures don't add up for December 2026 yet, so it stays at its last reading." }]);
    expect(december()).toEqual(['2026-12', 'usage', '30.00', 'billed', '2026-12-30']);
    expect((await sync(db, '2027-01-02T13:10:00Z', usage(131.5, 1))).gaps).toEqual([]);
    expect(december()).toEqual(['2026-12', 'usage', '30.50', 'billed', '2026-12-31']);
  });

  it('closes an idle month at zero despite rounding', async () => {
    const db = new Database(':memory:');
    await sync(db, '2026-12-20T13:10:00Z', usage(12.34567891236, 0));
    expect((await sync(db, '2027-01-08T13:10:00Z', usage(12.34567891241, 0.00000000006))).gaps).toEqual([]);
    expect(rows(db)[1]).toEqual(['2026-12', 'usage', '0.00', 'billed', '2026-12-31']);
  });

  it('fails without touching rows when the figures are missing or the month turns over', async () => {
    const db = new Database(':memory:');
    await sync(db, '2026-12-21T13:10:00Z');
    const before = readServiceCosts(db);
    await expect(sync(db, '2026-12-22T13:10:00Z', { data: { usage: 5 } })).rejects.toThrow("OpenRouter's answer has no usage figures.");
    await expect(sync(db, '2026-12-22T13:10:00Z', new FakeResponse(401, TOKEN))).rejects.toThrow('OpenRouter refused the key (HTTP 401).');
    const clock = ['2026-12-31T23:59:59.900Z', '2027-01-01T00:00:00.100Z'];
    await expect(openrouter.sync({ db, credentials: { token: TOKEN }, options: {}, log: () => {}, fetch: fakeVendor(() => SYNTHETIC).fetch, now: () => new Date(clock.shift()!) }))
      .rejects.toThrow('The month ended while OpenRouter was being read.');
    expect(readServiceCosts(db)).toEqual(before);
  });

  it('keeps nothing else from the answer', async () => {
    const db = new Database(':memory:');
    await sync(db, '2026-12-21T13:10:00Z');
    const dump = db.serialize().toString('latin1');
    for (const s of [TOKEN, 'made...up1', 'user_synthetic']) expect(dump).not.toContain(s);
  });
});
