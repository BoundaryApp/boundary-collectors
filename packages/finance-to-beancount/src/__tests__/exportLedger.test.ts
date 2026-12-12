import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { exportLedger, runBeanCheck } from '../exportLedger.ts';
import { fixtureDb, NOW } from './fixture.ts';

const ok = () => ({ ok: true, output: '' });
const out = () => join(mkdtempSync(join(tmpdir(), 'bean-')), 'ledger');

describe('exportLedger', () => {
  it('creates manual.beancount once and keeps it across exports', () => {
    const dir = out();
    exportLedger(fixtureDb(), dir, { now: NOW, beanCheck: ok });
    expect(readFileSync(join(dir, 'manual.beancount'), 'utf8')).toBe('');
    writeFileSync(join(dir, 'manual.beancount'), '; my own entries\n');
    exportLedger(fixtureDb(), dir, { now: new Date(NOW.getTime() + 1000), beanCheck: ok });
    expect(readFileSync(join(dir, 'manual.beancount'), 'utf8')).toBe('; my own entries\n');
    expect(readdirSync(join(dir, '..'))).toEqual(['ledger']);
  });

  it('keeps every file and folder it did not generate', () => {
    const dir = out();
    exportLedger(fixtureDb(), dir, { now: NOW, beanCheck: ok });
    mkdirSync(join(dir, '.git'));
    writeFileSync(join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    writeFileSync(join(dir, 'notes.md'), 'mine\n');
    writeFileSync(join(dir, '2019.beancount'), 'stale generated year\n');
    exportLedger(fixtureDb(), dir, { now: new Date(NOW.getTime() + 1000), beanCheck: ok });
    expect(readFileSync(join(dir, '.git', 'HEAD'), 'utf8')).toBe('ref: refs/heads/main\n');
    expect(readFileSync(join(dir, 'notes.md'), 'utf8')).toBe('mine\n');
    expect(existsSync(join(dir, '2019.beancount'))).toBe(false);
  });

  it('keeps names.json between exports', () => {
    const dir = out();
    exportLedger(fixtureDb(), dir, { now: NOW, beanCheck: ok });
    const names = JSON.parse(readFileSync(join(dir, 'names.json'), 'utf8'));
    names['lunchmoney|category|10'] = 'Expenses:Food:Supermarket';
    writeFileSync(join(dir, 'names.json'), JSON.stringify(names));
    exportLedger(fixtureDb(), dir, { now: NOW, beanCheck: ok });
    expect(readFileSync(join(dir, 'accounts.beancount'), 'utf8')).toContain('open Expenses:Food:Supermarket');
  });

  it('keeps the previous ledger when bean-check reports another error', () => {
    const dir = out();
    exportLedger(fixtureDb(), dir, { now: NOW, beanCheck: ok });
    const before = readFileSync(join(dir, '2025.beancount'), 'utf8');
    const bad = () => ({ ok: false, output: `${dir}/2025.beancount:4:   Transaction does not balance: (-1.00 USD)\n` });
    expect(() => exportLedger(fixtureDb(), dir, { now: new Date(NOW.getTime() + 1000), beanCheck: bad })).toThrow('Transaction does not balance');
    expect(readFileSync(join(dir, '2025.beancount'), 'utf8')).toBe(before);
    expect(readdirSync(join(dir, '..'))).toEqual(['ledger']);
  });

  it('warns and swaps when only balance assertions fail', () => {
    const dir = out();
    const balance = () => ({
      ok: false,
      output: `${dir}/balances.beancount:1:   Balance failed for 'Liabilities:Example-Bank:Rewards-Card': expected -500.00 USD != accumulated -4.50 USD (495.50 too little)\n\n   2025-02-16 balance Liabilities:Example-Bank:Rewards-Card  -500.00 USD\n`,
    });
    const { warnings } = exportLedger(fixtureDb(), dir, { now: NOW, beanCheck: balance });
    expect(warnings.join('\n')).toContain('Balance failed');
    expect(existsSync(join(dir, 'main.beancount'))).toBe(true);
  });

  it('warns when bean-check is not installed', () => {
    const { warnings } = exportLedger(fixtureDb(), out(), { now: NOW, beanCheck: () => null });
    expect(warnings).toEqual(['bean-check is not on the PATH; the ledger was not checked.']);
  });

  const hasBeanCheck = !spawnSync('bean-check', ['--version']).error;
  it.skipIf(!hasBeanCheck)('writes a ledger bean-check accepts apart from balance assertions', () => {
    const dir = out();
    exportLedger(fixtureDb(), dir, { now: NOW, beanCheck: runBeanCheck });
  });
});
