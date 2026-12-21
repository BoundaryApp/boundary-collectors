import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { addDecimals, readServiceCosts } from '@boundarylabs/service-cost-tables';
import { FakeResponse, fakeVendor } from '@boundarylabs/service-cost-tables/testing';
import type { FakeRequest } from '@boundarylabs/service-cost-tables/testing';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import twilio, { credentialsFrom } from '../index.ts';

const SYNTHETIC = JSON.parse(readFileSync(join(import.meta.dirname, '../../synthetic-data/usage-records.json'), 'utf8'));
const SID = `AC${'0123456789abcdef'.repeat(2)}`;
const CREDENTIALS = { accountSid: SID, keySid: 'SKmadeup', keySecret: 'made-up-secret' };
const PATH = `/2010-04-01/Accounts/${SID}/Usage/Records.json`;

type Record_ = { category: string; price: string | null; [k: string]: unknown };
/** The synthetic answer, dated as asked and as of `asOf`. */
const answerFor = (asOf: string, change: (r: Record_[]) => Record_[] = (r) => r) => (req: FakeRequest) => ({
  ...SYNTHETIC,
  usage_records: change(SYNTHETIC.usage_records.map((r: Record_) => ({
    ...r, as_of: asOf, start_date: req.url.searchParams.get('StartDate'), end_date: req.url.searchParams.get('EndDate'),
  }))),
});

function sync(db: Database.Database, at: string, answer: (r: FakeRequest) => unknown = answerFor(at)) {
  const vendor = fakeVendor(answer);
  const result = twilio.sync({ db, credentials: CREDENTIALS, options: {}, log: () => {}, fetch: vendor.fetch, now: () => new Date(at) });
  return Object.assign(result, { requests: vendor.requests });
}
const asked = (requests: FakeRequest[]) => requests.map((r) => [r.url.searchParams.get('StartDate'), r.url.searchParams.get('EndDate')]);

describe('twilio sync', () => {
  it('splits a month into parts that add up to the total price', async () => {
    const db = new Database(':memory:');
    await sync(db, '2026-12-21T13:10:00Z');
    const rows = readServiceCosts(db, { month: '2026-12' });
    expect(Object.fromEntries(rows.map((r) => [r.part, r.amount]))).toEqual({
      numbers: '1.15', calls: '0.85', texts: '0.0516', lookups: '4.10', registration: '2.00', other: '0.012',
    });
    expect(addDecimals(...rows.map((r) => r.amount))).toBe('8.1636');
    expect(rows[0]).toMatchObject({ account: `twilio:${SID}`, currency: 'USD', moneySource: 'billed', partial: false, through: '2026-12-20' });
  });

  it('reads twelve months back at first, then only the current month', async () => {
    const db = new Database(':memory:');
    const first = sync(db, '2026-12-21T13:10:00Z');
    await first;
    expect(first.requests).toHaveLength(13);
    expect(asked(first.requests).slice(0, 2)).toEqual([['2026-12-01', '2026-12-21'], ['2026-11-01', '2026-11-30']]);
    expect(asked(first.requests).at(-1)).toEqual(['2025-12-01', '2025-12-31']);
    for (const r of first.requests) {
      expect([r.method, r.url.origin, r.url.pathname]).toEqual(['GET', 'https://api.twilio.com', PATH]);
      expect(r.headers.get('authorization')).toBe(`Basic ${Buffer.from('SKmadeup:made-up-secret').toString('base64')}`);
    }
    const second = sync(db, '2026-12-22T13:10:00Z');
    await second;
    expect(asked(second.requests)).toEqual([['2026-12-01', '2026-12-22']]);
  });

  it('reads last month through the 5th, and later while it has no final figure', async () => {
    const db = new Database(':memory:');
    await sync(db, '2026-12-30T13:10:00Z');
    for (const [at, months] of [['2027-01-05T13:10:00Z', 2], ['2027-01-06T13:10:00Z', 1]] as const) {
      const run = sync(db, at);
      await run;
      expect(run.requests).toHaveLength(months);
    }
    // January was last read on the 6th.
    const late = sync(db, '2027-02-10T13:10:00Z');
    await late;
    expect(asked(late.requests)).toEqual([['2027-02-01', '2027-02-10'], ['2027-01-01', '2027-01-31']]);
  });

  it("covers only the days before Twilio's own as_of time", async () => {
    const db = new Database(':memory:');
    await sync(db, '2026-12-21T13:10:00Z', answerFor('2026-12-19T22:00:00+00:00'));
    expect(readServiceCosts(db, { month: '2026-12' })[0].through).toBe('2026-12-18');
  });

  it('follows pages on the same path only', async () => {
    const db = new Database(':memory:');
    const paged = (next: string) => (req: FakeRequest) => {
      const all = answerFor('2026-12-21T13:10:00Z')(req);
      return req.url.searchParams.has('PageToken')
        ? { ...all, usage_records: all.usage_records.slice(5) }
        : { ...all, usage_records: all.usage_records.slice(0, 5), next_page_uri: next.replace('$Q', req.url.search) };
    };
    await sync(db, '2026-12-21T13:10:00Z', paged(`${PATH}$Q&Page=1&PageToken=x`));
    expect(readServiceCosts(db, { month: '2026-12' })).toHaveLength(6);
    for (const next of ['https://example.com/steal', `/2010-04-01/Accounts/${SID}/Messages.json`]) {
      const run = sync(new Database(':memory:'), '2026-12-21T13:10:00Z', paged(next));
      await expect(run).rejects.toThrow("Twilio's answer points its next page somewhere else.");
      expect(run.requests).toHaveLength(1);
    }
  });

  it('keeps raw records with a price, and those of months it did not read again', async () => {
    const db = new Database(':memory:');
    await sync(db, '2026-12-21T13:10:00Z');
    await sync(db, '2026-12-22T13:10:00Z', answerFor('2026-12-22T13:10:00Z', (r) => r.filter((x) => x.category !== 'mms')));
    const ids = db.prepare('SELECT remote_id FROM twilio_raw').pluck().all() as string[];
    expect(new Set(ids.map((id) => id.slice(0, 7))).size).toBe(13);
    expect(ids).toContain('2026-11:mms');
    expect(ids).not.toContain('2026-12:mms');
    expect(ids).not.toContain('2026-12:recordings');
  });

  it('counts a null total as zero only when nothing has a price', async () => {
    const db = new Database(':memory:');
    const nulls = answerFor('2026-12-21T13:10:00Z', (r) => r.map((x) => ({ ...x, price: null })));
    await sync(db, '2026-12-21T13:10:00Z', nulls);
    expect(readServiceCosts(db, { month: '2026-12' }).every((r) => r.amount === '0.00')).toBe(true);
    const onlyTotal = answerFor('2026-12-21T13:10:00Z', (r) => r.map((x) => (x.category === 'totalprice' ? { ...x, price: null } : x)));
    await expect(sync(db, '2026-12-21T13:10:00Z', onlyTotal)).rejects.toThrow("Twilio's answer has no total price.");
  });

  it('changes nothing when any month fails', async () => {
    const db = new Database(':memory:');
    await sync(db, '2026-12-31T13:10:00Z');
    const before = readServiceCosts(db);
    const good = answerFor('2027-01-02T13:10:00Z', (r) => r.map((x) => ({ ...x, price: '9.99' })));
    await expect(sync(db, '2027-01-02T13:10:00Z', (r) => (r.url.search.includes('2026-12') ? new FakeResponse(500, 'made-up-secret') : good(r)))).rejects.toThrow('Twilio returned HTTP 500.');
    const bad: [(r: Record_[]) => Record_[], string][] = [
      [(r) => r.filter((x) => x.category !== 'totalprice'), 'has no total price'],
      [(r) => r.map((x) => ({ ...x, price: 'private text' })), 'has a price that is not a number'],
      [(r) => r.map((x) => ({ ...x, start_date: '2011-08-23' })), 'covers other dates than the ones asked for'],
      [(r) => r.map((x) => (x.category === 'sms' ? { ...x, price_unit: 'eur' } : x)), 'mixes currencies'],
    ];
    for (const [change, message] of bad) await expect(sync(db, '2027-01-02T13:10:00Z', answerFor('2027-01-02T13:10:00Z', change))).rejects.toThrow(`Twilio's answer ${message}.`);
    expect(readServiceCosts(db)).toEqual(before);
  });
});

it('checks the account SID without repeating it', () => {
  const env = { TWILIO_ACCOUNT_SID: 'not-a-sid/..', TWILIO_BILLING_KEY_SID: 'SKmadeup', TWILIO_BILLING_KEY_SECRET: 's' };
  expect(() => credentialsFrom(env)).toThrow(/^TWILIO_ACCOUNT_SID must be AC followed by 32 hex characters\.$/);
  expect(() => credentialsFrom({ ...env, TWILIO_BILLING_KEY_SECRET: undefined })).toThrow('Set TWILIO_BILLING_KEY_SECRET.');
  expect(credentialsFrom({ ...env, TWILIO_ACCOUNT_SID: SID }).accountSid).toBe(SID);
});
