import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { requiredInput, runSourceCli } from '@boundarylabs/sqlite-source';
import Database from 'better-sqlite3';
import { afterEach, expect, it, vi } from 'vitest';
import example from '../index.ts';

const SYNTHETIC = join(import.meta.dirname, '../../synthetic-data/entries.json');

const run = (file: string, env: NodeJS.ProcessEnv) =>
  runSourceCli(example, ['sync', file], env, () => ({}),
    (e) => ({ export: requiredInput(e, example.manifest, 'export') }));

afterEach(() => vi.restoreAllMocks());

it('exits 2 naming the variable when the export input is unset', async () => {
  const err: string[] = [];
  vi.spyOn(process.stderr, 'write').mockImplementation((s) => (err.push(String(s)), true));
  expect(await run(join(mkdtempSync(join(tmpdir(), 'cli-')), 'x.db'), {})).toBe(2);
  expect(err.join('')).toContain('Set EXAMPLE_EXPORT.');
});

it('syncs the synthetic export and records the run', async () => {
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  const file = join(mkdtempSync(join(tmpdir(), 'cli-')), 'x.db');
  expect(await run(file, { EXAMPLE_EXPORT: SYNTHETIC })).toBe(0);
  const db = new Database(file);
  expect(db.prepare('SELECT count(*) FROM example_entries').pluck().get()).toBe(3);
  expect(db.prepare('SELECT outcome, account FROM sync_runs').get()).toEqual({ outcome: 'ok', account: 'example:ada.lovelace@example.com' });
  expect(db.prepare('SELECT provider FROM accounts').pluck().get()).toBe('example');
});
