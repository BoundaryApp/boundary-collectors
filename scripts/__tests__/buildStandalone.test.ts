import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { beforeAll, describe, expect, it } from 'vitest';
import { bundle, cleanCommit, COLLECTORS } from '../build-standalone.ts';
import { SYNTHETIC_ENV } from './syntheticVendors.ts';

const ROOT = join(import.meta.dirname, '../..');

describe('built collectors', () => {
  // Outside the repository, with better-sqlite3 as the only package in reach.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'standalone-')));
  const out = join(dir, 'collectors');
  let files: Record<string, string>;
  const run = (id: string, args: string[], env: Record<string, string>, node: string[] = []) =>
    spawnSync(process.execPath, [...node, join(out, `${id}-to-sqlite.mjs`), ...args], { cwd: dir, env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });

  beforeAll(() => {
    files = bundle(out);
    mkdirSync(join(dir, 'node_modules'));
    symlinkSync(realpathSync(join(ROOT, 'node_modules/better-sqlite3')), join(dir, 'node_modules/better-sqlite3'));
  }, 60_000);

  it('writes one file and a manifest each, with their checksums', () => {
    expect(readdirSync(out).sort()).toEqual(COLLECTORS.flatMap((id) => [`${id}-to-sqlite.mjs`, `${id}.datasource.json`]).sort());
    for (const [name, sum] of Object.entries(files)) expect(createHash('sha256').update(readFileSync(join(out, name))).digest('hex')).toBe(sum);
  });

  it.each(COLLECTORS)('%s imports only Node and better-sqlite3, and names no local path', (id) => {
    const code = readFileSync(join(out, `${id}-to-sqlite.mjs`), 'utf8');
    const imports = [...code.matchAll(/^import .*?from "([^"]+)";$/gm)].map((m) => m[1]);
    expect(imports).toContain('better-sqlite3');
    expect(imports.filter((i) => i !== 'better-sqlite3' && !i.startsWith('node:'))).toEqual([]);
    expect(code).not.toMatch(/\.\.\/|\/Users\//);
  });

  it.each(COLLECTORS)('%s exits 2 naming a missing variable, without creating the file', (id) => {
    const { status, stderr } = run(id, ['sync', 'missing.db'], {});
    expect([status, stderr]).toEqual([2, expect.stringMatching(/^Set [A-Z_]+\.\n$/)]);
    expect(readdirSync(dir)).not.toContain('missing.db');
    for (const { env } of JSON.parse(readFileSync(join(out, `${id}.datasource.json`), 'utf8')).credentials) {
      const { [env as keyof typeof SYNTHETIC_ENV]: _, ...rest } = SYNTHETIC_ENV;
      const missing = run(id, ['sync', 'missing.db'], rest);
      expect([missing.status, missing.stderr]).toEqual([2, `Set ${env}.\n`]);
    }
  });

  it('syncs all five into one file', () => {
    for (const id of COLLECTORS) {
      const { status, stderr } = run(id, ['sync', 'costs.db'], SYNTHETIC_ENV, ['--import', join(import.meta.dirname, 'fakeFetch.ts')]);
      expect([status, stderr.replace(/^.*(ExperimentalWarning|--trace-warnings).*\n/gm, '')]).toEqual([0, '']);
    }
    const db = new Database(join(dir, 'costs.db'), { readonly: true });
    expect(db.prepare('SELECT DISTINCT source FROM service_costs ORDER BY source').pluck().all()).toEqual([...COLLECTORS].sort());
    expect(db.prepare("SELECT count(*) FROM sync_runs WHERE outcome = 'ok'").pluck().get()).toBe(5);
    db.close();
  });
});

describe('cleanCommit', () => {
  it('refuses a changed or untracked file and returns the commit of a clean tree', () => {
    const dir = mkdtempSync(join(tmpdir(), 'repo-'));
    const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
    git('init', '-q');
    git('config', 'user.name', 'Ada Lovelace');
    git('config', 'user.email', 'ada@example.com');
    git('config', 'commit.gpgsign', 'false');
    writeFileSync(join(dir, 'a.txt'), 'one');
    expect(() => cleanCommit(dir)).toThrow(/^Commit the changes in /);
    git('add', '.');
    git('commit', '-q', '-m', 'one');
    expect(cleanCommit(dir)).toBe(git('rev-parse', 'HEAD'));
    writeFileSync(join(dir, 'a.txt'), 'two');
    expect(() => cleanCommit(dir)).toThrow(/^Commit the changes in /);
  });
});
