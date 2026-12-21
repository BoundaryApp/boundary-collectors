import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readServiceCosts } from '@boundarylabs/service-cost-tables';
import { FakeResponse, fakeVendor } from '@boundarylabs/service-cost-tables/testing';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import vapi from '../index.ts';

const SYNTHETIC = JSON.parse(readFileSync(join(import.meta.dirname, '../../synthetic-data/analytics.json'), 'utf8'));
const TOKEN = 'made-up-vapi-key';

type Row = { date?: string; cost?: unknown; transport?: unknown };
const answer = (months: Record<string, Row[]>) => Object.entries(months).map(([name, result]) => ({ name, result }));

function sync(db: Database.Database, at: string, body: unknown = SYNTHETIC) {
  const vendor = fakeVendor(() => body);
  const result = vapi.sync({ db, credentials: { token: TOKEN }, options: {}, log: () => {}, fetch: vendor.fetch, now: () => new Date(at) });
  return Object.assign(result, { requests: vendor.requests });
}
const amounts = (db: Database.Database, month: string) => Object.fromEntries(readServiceCosts(db, { month }).map((r) => [r.part, r.amount]));

describe('vapi sync', () => {
  it('splits transport from the rest and is always partial, with a gap', async () => {
    const db = new Database(':memory:');
    const { gaps } = await sync(db, '2026-12-21T13:10:00Z');
    expect(amounts(db, '2026-12')).toEqual({ calls: '1.50', transport: '0.35' });
    expect(readServiceCosts(db)[0]).toMatchObject({ moneySource: 'billed', partial: true, through: '2026-12-20', currency: 'USD' });
    expect(gaps).toEqual([{ message: "Vapi's figure covers calls only. Chats, plan fees and add-ons aren't in it." }]);
  });

  it('makes one request, the analytics query, even for two months', async () => {
    const run = sync(new Database(':memory:'), '2027-01-03T13:10:00Z', answer({ '2027-01': [], '2026-12': [] }));
    await run;
    expect(run.requests.map((r) => [r.method, r.url.href])).toEqual([['POST', 'https://api.vapi.ai/analytics']]);
    expect(run.requests[0].body).toEqual({
      queries: ['2027-01', '2026-12'].map((name) => ({
        name, table: 'call',
        timeRange: { step: 'day', start: `${name}-01T00:00:00.000Z`, end: name === '2026-12' ? '2026-12-31T23:59:59.999Z' : '2027-01-03T13:10:00.000Z', timezone: 'UTC' },
        operations: [{ operation: 'sum', column: 'cost', alias: 'cost' }, { operation: 'sum', column: 'costBreakdown.transport', alias: 'transport' }],
      })),
    });
  });

  it('keeps days Vapi no longer returns, or returns lower', async () => {
    const db = new Database(':memory:');
    await sync(db, '2026-12-10T13:10:00Z', answer({ '2026-12': [{ date: '2026-12-03', cost: 2, transport: 0.5 }, { date: '2026-12-10', cost: 1, transport: 0 }] }));
    await sync(db, '2026-12-21T13:10:00Z', answer({ '2026-12': [{ date: '2026-12-10', cost: '1.75', transport: '0.25' }] }));
    expect(amounts(db, '2026-12')).toEqual({ calls: '3.00', transport: '0.75' });
    await sync(db, '2026-12-24T13:10:00Z', answer({ '2026-12': [{ date: '2026-12-10', cost: 0.2, transport: 0 }] }));
    expect(amounts(db, '2026-12')).toEqual({ calls: '3.00', transport: '0.75' });
  });

  it('reads an unfinished last month after the 5th', async () => {
    const db = new Database(':memory:');
    await sync(db, '2026-12-21T13:10:00Z');
    await sync(db, '2027-01-09T13:10:00Z', answer({ '2027-01': [], '2026-12': [{ date: '2026-12-30', cost: 1, transport: 0 }] }));
    expect(amounts(db, '2026-12')).toEqual({ calls: '2.50', transport: '0.35' });
    expect(readServiceCosts(db, { month: '2026-12' })[0].through).toBe('2026-12-31');
    const next = sync(db, '2027-01-10T13:10:00Z', answer({ '2027-01': [] }));
    await next;
    expect((next.requests[0].body as { queries: unknown[] }).queries).toHaveLength(1);
  });

  it('catches up on every unfinished month after an outage, and says calls may be missing', async () => {
    const db = new Database(':memory:');
    await sync(db, '2026-11-20T13:10:00Z', answer({ '2026-11': [{ date: '2026-11-03', cost: 2, transport: 0 }] }));
    const run = sync(db, '2027-01-08T13:10:00Z', answer({ '2027-01': [], '2026-12': [{ date: '2026-12-30', cost: 1, transport: 0 }], '2026-11': [] }));
    expect((await run).gaps![1].message).toBe("Vapi wasn't read for more than 14 days before this, so some calls since 2026-11-20 may be missing.");
    expect(readServiceCosts(db).filter((r) => r.part === 'calls').map((r) => [r.month, r.amount, r.through])).toEqual([
      ['2026-11', '2.00', '2026-11-30'], ['2026-12', '1.00', '2026-12-31'], ['2027-01', '0.00', '2027-01-07'],
    ]);
    const next = await sync(db, '2027-01-09T13:10:00Z', answer({ '2027-01': [] }));
    expect(next.gaps).toHaveLength(1);
  });

  it('counts no calls, or a null sum, as zero', async () => {
    const db = new Database(':memory:');
    await sync(db, '2026-12-21T13:10:00Z', answer({ '2026-12': [] }));
    expect(amounts(db, '2026-12')).toEqual({ calls: '0.00', transport: '0.00' });
    await sync(db, '2026-12-21T13:10:00Z', answer({ '2026-12': [{ date: '2026-12-02', cost: null, transport: null }] }));
    expect(amounts(db, '2026-12')).toEqual({ calls: '0.00', transport: '0.00' });
  });

  it('fails, changing no rows, rather than read a missing figure as zero', async () => {
    const db = new Database(':memory:');
    await sync(db, '2026-12-21T13:10:00Z');
    const before = readServiceCosts(db);
    const bad: [unknown, string][] = [
      [{}, "Vapi's answer has no call costs."],
      [answer({ other: [] }), "Vapi's answer has no call costs."],
      [answer({ '2026-12': [{ date: '2026-12-02', cost: 1 }] }), "Vapi's answer has no cost figures."],
      [answer({ '2026-12': [{ cost: 1, transport: 0 }] }), "Vapi's answer has a cost without a day in the month asked for."],
      [new FakeResponse(401, TOKEN), 'Vapi refused the key (HTTP 401).'],
    ];
    for (const [body, message] of bad) await expect(sync(db, '2026-12-22T13:10:00Z', body)).rejects.toThrow(message);
    expect(readServiceCosts(db)).toEqual(before);
  });
});
