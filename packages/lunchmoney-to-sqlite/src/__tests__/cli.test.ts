import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { main } from '../cli.ts';

afterEach(() => vi.restoreAllMocks());

it('exits 2 naming LUNCHMONEY_TOKEN when it is unset', async () => {
  const err: string[] = [];
  vi.spyOn(process.stderr, 'write').mockImplementation((s) => (err.push(String(s)), true));
  expect(await main(['sync', join(mkdtempSync(join(tmpdir(), 'lm-cli-')), 'x.db')], {})).toBe(2);
  expect(err.join('')).toContain('Set LUNCHMONEY_TOKEN.');
});
