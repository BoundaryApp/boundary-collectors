#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { applyFinanceSchema } from '@boundarylabs/finance-tables';
import Database from 'better-sqlite3';
import { actualEnv, openActual as openActualDefault } from './actualApi.ts';
import type { ActualEnv } from './actualApi.ts';
import { runMap } from './mapping.ts';
import type { ActualPort } from './port.ts';
import { readlinePrompter } from './prompt.ts';
import type { Prompter } from './prompt.ts';
import { statusText } from './status.ts';
import { undoBalance } from './startingBalance.ts';
import { applyActualSchema, finishRun, startRun } from './state.ts';
import { runRecurring, runSync } from './sync.ts';

const USAGE = 'Usage: finance-to-actual <map|sync|recurring|undo-balance|status> <file.db> [account|run] [--yes] [--dry-run] [--recurring]\n';
const COMMANDS = new Set(['map', 'sync', 'recurring', 'undo-balance', 'status']);
const FLAGS = new Set(['--yes', '--dry-run', '--recurring']);

export interface CliDeps {
  openActual?: (env: ActualEnv) => Promise<ActualPort>;
  prompter?: Prompter;
}

/** Runs one command; returns the exit code: 2 for a usage or settings error, before connecting; 1 for a failure. */
export async function main(argv: string[], env: NodeJS.ProcessEnv, deps: CliDeps = {}): Promise<number> {
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  const [command, file, arg, ...rest] = argv.filter((a) => !a.startsWith('--'));
  const usage = () => (process.stderr.write(USAGE), 2);
  if (!command || !COMMANDS.has(command) || !file || rest.length || [...flags].some((f) => !FLAGS.has(f))) return usage();
  if (command === 'undo-balance' && !arg) return usage();
  if (arg && !['undo-balance', 'status'].includes(command)) return usage();
  if (command === 'status' && arg && !/^\d+$/.test(arg)) return usage();

  let settings: ActualEnv | null = null;
  if (command !== 'status') {
    try {
      settings = actualEnv(env);
    } catch (e) {
      process.stderr.write(`${(e as Error).message}\n`);
      return 2;
    }
  }
  let db: Database.Database;
  try {
    db = new Database(file, { fileMustExist: true });
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n`);
    return 2;
  }
  let port: ActualPort | null = null;
  const prompter = deps.prompter ?? (command === 'status' ? null : readlinePrompter());
  try {
    applyFinanceSchema(db);
    applyActualSchema(db);
    if (command === 'status') {
      process.stdout.write(statusText(db, arg ? Number(arg) : undefined));
      return 0;
    }
    port = await (deps.openActual ?? openActualDefault)(settings!);
    let code = 0;
    const now = new Date();
    const opts = { yes: flags.has('--yes'), dryRun: flags.has('--dry-run'), now };
    if (command === 'map') {
      await runMap(db, port, prompter!, { now, onlyUnmapped: false });
    } else if (command === 'sync') {
      const { runId, outcome } = await runSync(db, port, prompter!, { ...opts, recurring: flags.has('--recurring') });
      process.stdout.write(`Run ${runId}: ${outcome}. finance-to-actual status ${file} ${runId} lists its events.\n`);
      if (outcome === 'error') code = 1;
    } else if (command === 'recurring') {
      const { runId, outcome } = await runRecurring(db, port, prompter!, opts);
      process.stdout.write(`Run ${runId}: ${outcome}.\n`);
    } else {
      const accounts = await port.accounts();
      const account = accounts.find((a) => a.id === arg) ?? accounts.find((a) => a.name === arg);
      if (!account) throw new Error(`No Actual account with the id or name ${arg}.`);
      const runId = startRun(db, 'undo-balance', port.budgetId, now);
      try {
        const done = await undoBalance(db, port, port.budgetId, account.id);
        finishRun(db, runId, 'ok', {}, null, new Date());
        process.stdout.write(`${done}\n`);
      } catch (e) {
        finishRun(db, runId, 'error', {}, (e as Error).message, new Date());
        throw e;
      }
    }
    const opened = port;
    port = null;
    await opened?.close();
    return code;
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n`);
    return 1;
  } finally {
    (prompter as { close?: () => void } | null)?.close?.();
    // After a failure the budget is still closed; that close's own error would hide the first.
    if (port) await port.close().catch(() => {});
    db.close();
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
if (isMain) process.exitCode = await main(process.argv.slice(2), process.env);
