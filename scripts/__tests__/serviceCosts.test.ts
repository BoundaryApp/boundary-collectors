import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runSourceCli } from '../../packages/service-cost-tables/node_modules/@boundarylabs/sqlite-source/src/index.ts';
import type { DataSource } from '../../packages/service-cost-tables/node_modules/@boundarylabs/sqlite-source/src/index.ts';
import { FakeResponse, fakeVendor } from '../../packages/service-cost-tables/src/testing.ts';
import type { FakeRequest } from '../../packages/service-cost-tables/src/testing.ts';
import hunter from '../../packages/hunter-to-sqlite/src/index.ts';
import openrouter from '../../packages/openrouter-to-sqlite/src/index.ts';
import twilio, { credentialsFrom as twilioCredentials } from '../../packages/twilio-to-sqlite/src/index.ts';
import unipile, { credentialsFrom as unipileCredentials } from '../../packages/unipile-to-sqlite/src/index.ts';
import vapi from '../../packages/vapi-to-sqlite/src/index.ts';
import { SYNTHETIC_ENV as ENV, syntheticAnswer } from './syntheticVendors.ts';

const SOURCES: [DataSource<any, any>, unknown][] = [
  [openrouter, { token: ENV.OPENROUTER_API_KEY }],
  [twilio, twilioCredentials(ENV)],
  [vapi, { token: ENV.VAPI_API_KEY }],
  [hunter, { token: ENV.HUNTER_API_KEY }],
  [unipile, unipileCredentials(ENV)],
];

let file: string;
let stderr: string[];
beforeEach(() => {
  file = join(mkdtempSync(join(tmpdir(), 'costs-')), 'costs.db');
  stderr = [];
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.spyOn(process.stderr, 'write').mockImplementation((s) => (stderr.push(String(s)), true));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Runs all five through the CLI against one file, as Groundwork's daily task does. */
async function runAll(at: string, answer: (r: FakeRequest) => unknown = syntheticAnswer): Promise<number[]> {
  vi.setSystemTime(new Date(at));
  vi.stubGlobal('fetch', fakeVendor(answer).fetch);
  const codes: number[] = [];
  for (const [source, credentials] of SOURCES) codes.push(await runSourceCli(source, ['sync', file], {}, () => credentials));
  return codes;
}

function tables(withReadAt = false) {
  const db = new Database(file, { readonly: true });
  const all = Object.fromEntries(['service_costs', 'service_allowances', 'service_counts'].map((t) =>
    [t, (db.prepare(`SELECT * FROM ${t} ORDER BY 1, 2, 3, 4, 5`).all() as Record<string, unknown>[]).map(({ read_at, ...row }) => (withReadAt ? { ...row, read_at } : row))]));
  db.close();
  return all;
}
const query = (sql: string) => {
  const db = new Database(file, { readonly: true });
  try { return db.prepare(sql).all(); } finally { db.close(); }
};

it('gives the same rows when all five run twice against one file', async () => {
  expect(await runAll('2026-12-21T13:10:00Z')).toEqual([0, 0, 0, 0, 0]);
  const first = tables();
  expect(new Set(first.service_costs.map((r) => r.source))).toEqual(new Set(['openrouter', 'twilio', 'vapi', 'hunter', 'unipile']));
  expect(await runAll('2026-12-21T14:10:00Z')).toEqual([0, 0, 0, 0, 0]);
  expect(tables()).toEqual(first);
});

it.each(['openrouter.ai', 'api.twilio.com', 'api.vapi.ai', 'api.hunter.io', 'api.unipile.com'])(
  'keeps every figure when %s fails, and the others still sync', async (host) => {
    await runAll('2026-12-21T13:10:00Z');
    const before = tables(true);
    const failing = SOURCES.findIndex((_, i) => ['openrouter.ai', 'api.twilio.com', 'api.vapi.ai', 'api.hunter.io', 'api.unipile.com'][i] === host);
    const id = SOURCES[failing][0].manifest.id;
    const secrets = Object.values(ENV).filter((v) => !v.startsWith('https'));
    const codes = await runAll('2026-12-22T13:10:00Z', (r) => (r.url.hostname === host ? new FakeResponse(500, `private body ${secrets.join(' ')}`) : syntheticAnswer(r)));
    expect(codes).toEqual(SOURCES.map((_, i) => (i === failing ? 1 : 0)));

    const after = tables(true);
    for (const t of Object.keys(before)) expect(after[t].filter((r) => r.source === id)).toEqual(before[t].filter((r) => r.source === id));
    for (const r of after.service_costs.filter((r) => r.source !== id && r.month === '2026-12')) expect(r.read_at).toBe('2026-12-22T13:10:00.000Z');

    const [run] = query(`SELECT outcome, error FROM sync_runs WHERE source = '${id}' ORDER BY id DESC LIMIT 1`) as { outcome: string; error: string }[];
    expect(run.outcome).toBe('error');
    for (const text of [run.error, stderr.join('')]) for (const s of ['private body', 'http', ...secrets]) expect(text).not.toContain(s);
  }
);

it('closes the exact month for OpenRouter when all five cross a month boundary', async () => {
  const usage = (total: number, month: number) => (r: FakeRequest) =>
    r.url.hostname === 'openrouter.ai' ? { data: { usage: total, usage_monthly: month } } : syntheticAnswer(r);
  await runAll('2026-12-31T13:10:00Z', usage(130.1, 30.1));
  await runAll('2027-01-01T13:10:00Z', usage(132.85, 0.4));
  expect(query("SELECT month, amount, through FROM service_costs WHERE source = 'openrouter' AND part = 'usage' ORDER BY month")).toEqual([
    { month: '2026-12', amount: '32.45', through: '2026-12-31' },
    { month: '2027-01', amount: '0.40', through: null },
  ]);
});

it('records each run and its gaps', async () => {
  await runAll('2026-12-21T13:10:00Z');
  const runs = query('SELECT source, outcome, gaps FROM sync_runs ORDER BY id') as { source: string; outcome: string; gaps: string }[];
  expect(runs.map((r) => [r.source, r.outcome, JSON.parse(r.gaps).length])).toEqual([
    ['openrouter', 'ok', 0], ['twilio', 'ok', 0], ['vapi', 'ok', 1], ['hunter', 'ok', 0], ['unipile', 'ok', 0],
  ]);
});
