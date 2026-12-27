#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';
import { exportLedger } from './exportLedger.ts';
import type { BeanCheck } from './exportLedger.ts';

/** `finance-to-beancount export <file.db>`: 2 for a usage error, 1 when the export fails. */
export function main(argv: string[], env: NodeJS.ProcessEnv, beanCheck?: BeanCheck): number {
  const [command, file] = argv;
  if (command !== 'export' || !file) {
    process.stderr.write('Usage: finance-to-beancount export <file.db>\n');
    return 2;
  }
  const dir = env.FINANCE_BEANCOUNT_DIR;
  if (!dir) {
    process.stderr.write('Set FINANCE_BEANCOUNT_DIR.\n');
    return 2;
  }
  // `env NAME=~/x` reaches here unexpanded from zsh and fish; resolving it would write under the current folder.
  if (dir.startsWith('~')) {
    process.stderr.write(`FINANCE_BEANCOUNT_DIR is ${dir}, which your shell did not expand. Use $HOME or a full path.\n`);
    return 2;
  }
  let db: Database.Database;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    return 2;
  }
  try {
    const { warnings } = exportLedger(db, resolve(dir), { now: new Date(), beanCheck });
    for (const w of warnings) process.stderr.write(`${w}\n`);
    process.stdout.write(`Wrote the ledger to ${resolve(dir)}\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    return 1;
  } finally {
    db.close();
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
if (isMain) process.exitCode = main(process.argv.slice(2), process.env);
