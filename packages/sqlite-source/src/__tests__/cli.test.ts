import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { requiredInput, runSourceCli } from '../cli.ts';
import type { DataSource } from '../types.ts';

const manifest = { id: 'fake', displayName: 'Fake', kind: 'data-source' as const, credentials: [], sync: { everyMinutes: 60 }, tables: [], actions: [] };

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((s) => (out.push(String(s)), true));
  vi.spyOn(process.stderr, 'write').mockImplementation((s) => (err.push(String(s)), true));
  return { out, err };
}

describe('runSourceCli', () => {
  it('prints usage and exits 2 without a db path', async () => {
    const { err } = capture();
    const source: DataSource<{}> = { manifest, sync: async () => ({ accounts: [] }) };
    expect(await runSourceCli(source, ['sync'], {}, () => ({}))).toBe(2);
    expect(err.join('')).toContain('Usage: fake-to-sqlite sync <file.db>');
    vi.restoreAllMocks();
  });

  it('applies the schema, syncs and prints the result as JSON', async () => {
    const { out } = capture();
    const file = join(mkdtempSync(join(tmpdir(), 'cli-')), 'x.db');
    const source: DataSource<{ token: string }> = {
      manifest,
      sync: async ({ db, credentials }) => {
        expect(credentials.token).toBe('t');
        db.prepare('SELECT * FROM cursors').all();
        return { accounts: [] };
      },
    };
    expect(await runSourceCli(source, ['sync', file], { TOKEN: 't' }, (env) => ({ token: env.TOKEN! }))).toBe(0);
    expect(JSON.parse(out.join(''))).toEqual({ accounts: [] });
    expect(new Database(file).prepare("SELECT name FROM sqlite_master WHERE name = 'cursors'").get()).toBeTruthy();
    vi.restoreAllMocks();
  });

  it('exits 1 and prints the error when sync throws', async () => {
    const { err } = capture();
    const file = join(mkdtempSync(join(tmpdir(), 'cli-')), 'x.db');
    const source: DataSource<{}> = { manifest, sync: async () => { throw new Error('vultr returned HTTP 503'); } };
    expect(await runSourceCli(source, ['sync', file], {}, () => ({}))).toBe(1);
    expect(err.join('')).toContain('vultr returned HTTP 503');
    vi.restoreAllMocks();
  });

  it('exits 2 when credentials are missing', async () => {
    const { err } = capture();
    const source: DataSource<{}> = { manifest, sync: async () => ({ accounts: [] }) };
    const code = await runSourceCli(source, ['sync', 'x.db'], {}, () => { throw new Error('Set TOKEN'); });
    expect(code).toBe(2);
    expect(err.join('')).toContain('Set TOKEN');
    vi.restoreAllMocks();
  });
});

const dbFile = () => join(mkdtempSync(join(tmpdir(), 'cli-')), 'x.db');
const rows = (file: string, table: string) => new Database(file).prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];

describe('runSourceCli run records', () => {
  it('records an ok run with its account', async () => {
    capture();
    const file = dbFile();
    const source: DataSource<{}> = { manifest, sync: async () => ({ accounts: [{ account: 'fake:a', displayName: 'A' }], gaps: [{ message: 'm' }] }) };
    expect(await runSourceCli(source, ['sync', file], {}, () => ({}))).toBe(0);
    const [run] = rows(file, 'sync_runs');
    expect(run).toMatchObject({ source: 'fake', account: 'fake:a', outcome: 'ok', gaps: '[{"message":"m"}]', error: null });
    expect(run.ended_at).toEqual(expect.any(String));
    expect(rows(file, 'accounts')).toEqual([{ id: 'fake:a', provider: 'fake', display_name: 'A' }]);
    vi.restoreAllMocks();
  });

  it('records a null account for two accounts', async () => {
    capture();
    const file = dbFile();
    const source: DataSource<{}> = { manifest, sync: async () => ({ accounts: [{ account: 'fake:a', displayName: 'A' }, { account: 'fake:b', displayName: 'B' }] }) };
    expect(await runSourceCli(source, ['sync', file], {}, () => ({}))).toBe(0);
    expect(rows(file, 'sync_runs')[0]).toMatchObject({ account: null, outcome: 'ok' });
    expect(rows(file, 'accounts')).toHaveLength(2);
    vi.restoreAllMocks();
  });

  it('records an error run', async () => {
    capture();
    const file = dbFile();
    const source: DataSource<{}> = { manifest, sync: async () => { throw new Error('boom'); } };
    expect(await runSourceCli(source, ['sync', file], {}, () => ({}))).toBe(1);
    const [run] = rows(file, 'sync_runs');
    expect(run).toMatchObject({ source: 'fake', outcome: 'error', error: 'boom', account: null });
    expect(run.ended_at).toEqual(expect.any(String));
    vi.restoreAllMocks();
  });

  it('records nothing with recordRuns false', async () => {
    capture();
    const file = dbFile();
    const source: DataSource<{}> = { manifest, sync: async () => ({ accounts: [{ account: 'fake:a', displayName: 'A' }] }) };
    expect(await runSourceCli(source, ['sync', file], {}, () => ({}), undefined, { recordRuns: false })).toBe(0);
    expect(rows(file, 'sync_runs')).toEqual([]);
    expect(rows(file, 'accounts')).toEqual([]);
    vi.restoreAllMocks();
  });

  it('exits 1 with no run when prepare throws', async () => {
    const { err } = capture();
    const file = dbFile();
    const sync = vi.fn(async () => ({ accounts: [] }));
    const source: DataSource<{}> = { manifest, sync };
    const prepare = () => { throw new Error('bad prepare'); };
    expect(await runSourceCli(source, ['sync', file], {}, () => ({}), undefined, { prepare })).toBe(1);
    expect(err.join('')).toContain('bad prepare');
    expect(sync).not.toHaveBeenCalled();
    expect(rows(file, 'sync_runs')).toEqual([]);
    vi.restoreAllMocks();
  });

  it('runs prepare after the base schema', async () => {
    capture();
    let sawCursors = false;
    const prepare = (db: Database.Database) => { sawCursors = !!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'cursors'").get(); };
    const source: DataSource<{}> = { manifest, sync: async () => ({ accounts: [] }) };
    expect(await runSourceCli(source, ['sync', dbFile()], {}, () => ({}), undefined, { prepare })).toBe(0);
    expect(sawCursors).toBe(true);
    vi.restoreAllMocks();
  });
});

describe('requiredInput', () => {
  const withInputs = {
    ...manifest,
    inputs: [
      { name: 'export', env: 'FAKE_EXPORT', purpose: 'The export file.', kind: 'file' as const },
      { name: 'dir', env: 'FAKE_DIR', purpose: 'The export folder.', kind: 'directory' as const },
    ],
  };
  const dir = mkdtempSync(join(tmpdir(), 'input-'));
  const file = join(dir, 'export.json');
  writeFileSync(file, '{}');
  mkdirSync(join(dir, 'sub'));

  it('throws when the variable is unset', () => {
    expect(() => requiredInput({}, withInputs, 'export')).toThrow('Set FAKE_EXPORT.');
  });

  it('throws naming the variable and path when the path is missing', () => {
    expect(() => requiredInput({ FAKE_EXPORT: join(dir, 'nope') }, withInputs, 'export')).toThrow(`FAKE_EXPORT points to ${join(dir, 'nope')}, which doesn't exist.`);
  });

  it('throws when a file input is a directory', () => {
    expect(() => requiredInput({ FAKE_EXPORT: dir }, withInputs, 'export')).toThrow(`FAKE_EXPORT points to ${dir}, which isn't a file.`);
  });

  it('throws when a directory input is a file', () => {
    expect(() => requiredInput({ FAKE_DIR: file }, withInputs, 'dir')).toThrow(`FAKE_DIR points to ${file}, which isn't a directory.`);
  });

  it('throws for an unknown input name', () => {
    expect(() => requiredInput({}, withInputs, 'nope')).toThrow('Unknown input: nope');
  });

  it('returns an existing path', () => {
    expect(requiredInput({ FAKE_EXPORT: file }, withInputs, 'export')).toBe(file);
    expect(requiredInput({ FAKE_DIR: join(dir, 'sub') }, withInputs, 'dir')).toBe(join(dir, 'sub'));
  });
});
