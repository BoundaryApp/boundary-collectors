#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { requiredEnv, runSourceCli } from '@boundarylabs/sqlite-source';
import lunchmoney from './index.ts';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** `lunchmoney-to-sqlite sync <file.db>`; returns the exit code. */
export function main(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  return runSourceCli(
    lunchmoney,
    argv,
    env,
    (e) => ({ token: requiredEnv(e, 'LUNCHMONEY_TOKEN') }),
    (e) => {
      const since = e.LUNCHMONEY_SINCE ?? '2000-01';
      if (!MONTH.test(since)) throw new Error(`LUNCHMONEY_SINCE must be a month like 2019-06, not ${since}.`);
      return { since, full: e.LUNCHMONEY_FULL === '1' };
    }
  );
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
if (isMain) process.exitCode = await main(process.argv.slice(2), process.env);
