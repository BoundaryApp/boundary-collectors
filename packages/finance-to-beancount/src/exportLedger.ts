import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { latestBalances, readFinAccounts, readFinCategories, readFinTransactions } from '@boundarylabs/finance-tables';
import type Database from 'better-sqlite3';
import { assignNames, loadNames } from './names.ts';
import { renderLedger } from './render.ts';

export { assignNames, loadNames, sanitizeSegment, type Names } from './names.ts';
export { renderLedger, type LedgerInput } from './render.ts';

/** Files every export rewrites; any other entry in the folder is kept. */
const GENERATED = /^(main|accounts|balances|\d{4})\.beancount$/;

/** Checks a ledger folder; null when bean-check is not installed. */
export type BeanCheck = (dir: string) => { ok: boolean; output: string } | null;

/** Runs `bean-check main.beancount` in the folder. */
export const runBeanCheck: BeanCheck = (dir) => {
  const result = spawnSync('bean-check', ['main.beancount'], { cwd: dir, encoding: 'utf8' });
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return null;
  if (result.error) return { ok: false, output: result.error.message };
  return { ok: result.status === 0, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
};

/** bean-check's error lines start `<file>:<line>:`; the indented lines after one are its context. */
function errorLines(output: string): string[] {
  return output.split('\n').filter((line) => /^\S.*:\d+:\s/.test(line));
}

/**
 * Writes the ledger from the finance tables into `dir`. It renders into a sibling temp folder,
 * carries over `names.json` (with new names added) and every file it does not generate, such as
 * `manual.beancount` (created empty once) or a `.git` folder, runs
 * bean-check, and only then swaps the folder in. Failed balance assertions are warnings; any other
 * bean-check error throws and leaves `dir` as it was.
 */
export function exportLedger(db: Database.Database, dir: string, opts: { now: Date; beanCheck?: BeanCheck }): { warnings: string[] } {
  const check = opts.beanCheck ?? runBeanCheck;
  const accounts = readFinAccounts(db);
  const categories = readFinCategories(db);
  const names = assignNames(loadNames(join(dir, 'names.json')), accounts, categories);
  const files = renderLedger({ accounts, categories, transactions: readFinTransactions(db), balances: latestBalances(db), names });

  const tmp = `${dir}.tmp-${opts.now.getTime()}`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  const warnings: string[] = [];
  try {
    for (const [name, content] of Object.entries(files)) writeFileSync(join(tmp, name), content);
    writeFileSync(join(tmp, 'names.json'), `${JSON.stringify(Object.fromEntries(Object.entries(names).sort()), null, 2)}\n`);
    // Everything the export does not write (manual.beancount, a .git folder, notes) moves across unchanged.
    for (const entry of existsSync(dir) ? readdirSync(dir) : []) {
      if (entry === 'names.json' || GENERATED.test(entry)) continue;
      cpSync(join(dir, entry), join(tmp, entry), { recursive: true, preserveTimestamps: true });
    }
    if (!existsSync(join(tmp, 'manual.beancount'))) writeFileSync(join(tmp, 'manual.beancount'), '');

    const result = check(tmp);
    if (result === null) {
      warnings.push('bean-check is not on the PATH; the ledger was not checked.');
    } else if (!result.ok) {
      const errors = errorLines(result.output);
      const other = errors.filter((line) => !line.includes('Balance failed'));
      if (other.length || errors.length === 0) throw new Error(`bean-check rejected the ledger; the previous one is kept.\n${result.output.split(tmp).join(dir)}`);
      warnings.push(...errors.map((line) => line.split(tmp).join(dir)));
    }
  } catch (error) {
    rmSync(tmp, { recursive: true, force: true });
    throw error;
  }

  const old = `${dir}.old-${opts.now.getTime()}`;
  if (existsSync(dir)) renameSync(dir, old);
  renameSync(tmp, dir);
  rmSync(old, { recursive: true, force: true });
  return { warnings };
}
