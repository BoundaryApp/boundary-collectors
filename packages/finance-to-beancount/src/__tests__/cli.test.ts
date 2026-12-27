import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { main } from '../cli.ts';
import { fixtureDb } from './fixture.ts';

afterEach(() => vi.restoreAllMocks());

function capture() {
  const err: string[] = [];
  vi.spyOn(process.stderr, 'write').mockImplementation((s) => (err.push(String(s)), true));
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  return err;
}

it('exits 2 naming FINANCE_BEANCOUNT_DIR when it is unset', () => {
  const err = capture();
  expect(main(['export', 'x.db'], {})).toBe(2);
  expect(err.join('')).toContain('Set FINANCE_BEANCOUNT_DIR.');
});

it('exits 2 on an unknown command', () => {
  capture();
  expect(main(['import', 'x.db'], { FINANCE_BEANCOUNT_DIR: '/nowhere' })).toBe(2);
});

it.each(['~', '~/ledger', '~ada/ledger'])('exits 2 on FINANCE_BEANCOUNT_DIR %s, which no shell expanded', (dir) => {
  const err = capture();
  expect(main(['export', 'x.db'], { FINANCE_BEANCOUNT_DIR: dir })).toBe(2);
  expect(err.join('')).toBe(`FINANCE_BEANCOUNT_DIR is ${dir}, which your shell did not expand. Use $HOME or a full path.\n`);
});

it('exports a database file', () => {
  const err = capture();
  const tmp = mkdtempSync(join(tmpdir(), 'bean-cli-'));
  const file = join(tmp, 'finance.db');
  const db = fixtureDb();
  return db.backup(file).then(() => {
    expect(main(['export', file], { FINANCE_BEANCOUNT_DIR: join(tmp, 'ledger') }, () => null)).toBe(0);
    expect(readFileSync(join(tmp, 'ledger', 'main.beancount'), 'utf8')).toContain('include "manual.beancount"');
    expect(err.join('')).toContain('bean-check is not on the PATH');
  });
});
