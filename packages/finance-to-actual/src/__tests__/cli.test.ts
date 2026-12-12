import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { main } from '../cli.ts';
import { emptyDb } from './helpers.ts';

afterEach(() => vi.restoreAllMocks());

function capture() {
  const err: string[] = [];
  const out: string[] = [];
  vi.spyOn(process.stderr, 'write').mockImplementation((s) => (err.push(String(s)), true));
  vi.spyOn(process.stdout, 'write').mockImplementation((s) => (out.push(String(s)), true));
  return { err, out };
}
const ENV = { ACTUAL_SERVER_URL: 'http://localhost:5006', ACTUAL_PASSWORD: 'synthetic-password', ACTUAL_BUDGET_ID: 'budget-1' };
const dbFile = async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'fta-cli-')), 'finance.db');
  await emptyDb().backup(file);
  return file;
};

it('exits 2 naming ACTUAL_DATA_DIR when it is unset, before connecting', async () => {
  const { err } = capture();
  const openActual = vi.fn();
  expect(await main(['sync', await dbFile()], ENV, { openActual })).toBe(2);
  expect(err.join('')).toContain('Set ACTUAL_DATA_DIR.');
  expect(openActual).not.toHaveBeenCalled();
});

it('exits 2 on an unknown command or a missing argument', async () => {
  const { err } = capture();
  expect(await main(['import', 'x.db'], ENV)).toBe(2);
  expect(await main(['undo-balance', 'x.db'], ENV)).toBe(2);
  expect(err.join('')).toContain('Usage: finance-to-actual');
});

it('prints status without connecting to Actual', async () => {
  const { out } = capture();
  expect(await main(['status', await dbFile()], {})).toBe(0);
  expect(out.join('')).toBe('No runs yet.\n');
});

it('exits 1 with the error when the connection fails, without the password', async () => {
  const { err } = capture();
  const openActual = vi.fn(async () => { throw new Error('login failed for synthetic-password'.replace('synthetic-password', '***')); });
  expect(await main(['sync', await dbFile(), '--yes'], { ...ENV, ACTUAL_DATA_DIR: tmpdir() }, { openActual })).toBe(1);
  expect(err.join('')).toContain('login failed');
  expect(err.join('')).not.toContain('synthetic-password');
});

it('exits 1 when the budget cannot be pushed to the server at the end', async () => {
  const { err } = capture();
  const { fakeActual } = await import('../testing/fakeActual.ts');
  const port = fakeActual();
  port.close = async () => { throw new Error('Closing the budget: sync failed'); };
  expect(await main(['recurring', await dbFile(), '--yes'], { ...ENV, ACTUAL_DATA_DIR: tmpdir() }, { openActual: async () => port })).toBe(1);
  expect(err.join('')).toContain('sync failed');
});
