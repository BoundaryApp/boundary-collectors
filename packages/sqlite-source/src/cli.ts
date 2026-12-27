import { statSync } from 'node:fs';
import Database from 'better-sqlite3';
import { upsertAccount } from './accounts.ts';
import { applyBaseSchema } from './schema.ts';
import type { DataSource, DataSourceManifest, SourceAccount } from './types.ts';

export interface CliOptions {
  /**
   * Creates the database's tables in place of `applyBaseSchema`. It must create the base tables too.
   * A schema that adds columns to `accounts` or `sync_runs` creates those first, then calls `applyBaseSchema`.
   */
  schema?: (db: Database.Database) => void;
  /** Runs after the base schema, before the sync: create the source's extra tables here. */
  prepare?: (db: Database.Database) => void;
  /** Record the run in `sync_runs` and the accounts it reached in `accounts`. Default true. */
  recordRuns?: boolean;
}

/**
 * Runs `<id>-to-sqlite sync <file.db>` for a data source. Returns the exit code: 2 for a usage,
 * credential or option error (before the database opens), 1 for any failure after it opens.
 */
export async function runSourceCli<C, O, A extends SourceAccount>(
  source: DataSource<C, O, A>,
  argv: string[],
  env: NodeJS.ProcessEnv,
  toCredentials: (env: NodeJS.ProcessEnv) => C,
  toOptions: (env: NodeJS.ProcessEnv) => O = () => ({}) as O,
  cli: CliOptions = {}
): Promise<number> {
  const [command, file] = argv;
  const id = source.manifest.id;
  if (command !== 'sync' || !file) {
    process.stderr.write(`Usage: ${id}-to-sqlite sync <file.db>\n`);
    return 2;
  }
  let credentials: C;
  let options: O;
  try {
    credentials = toCredentials(env);
    options = toOptions(env);
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    return 2;
  }
  const db = new Database(file);
  const record = cli.recordRuns !== false;
  let runId: number | bigint | null = null;
  const now = () => new Date().toISOString();
  try {
    db.pragma('journal_mode = WAL');
    (cli.schema ?? applyBaseSchema)(db);
    cli.prepare?.(db);
    if (record) {
      runId = db.prepare("INSERT INTO sync_runs (source, started_at, outcome) VALUES (?, ?, 'running')").run(id, now()).lastInsertRowid;
    }
    const result = await source.sync({
      db,
      credentials,
      options,
      log: (message, data) => process.stderr.write(`${message}${data ? ` ${JSON.stringify(data)}` : ''}\n`),
    });
    if (runId !== null) {
      db.transaction(() => {
        for (const a of result.accounts) upsertAccount(db, { id: a.account, provider: id, displayName: a.displayName });
        db.prepare("UPDATE sync_runs SET ended_at = ?, outcome = 'ok', account = ?, gaps = ? WHERE id = ?").run(
          now(), result.accounts.length === 1 ? result.accounts[0].account : null, JSON.stringify(result.gaps ?? []), runId
        );
      })();
    }
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  } catch (error) {
    const message = (error as Error).message;
    process.stderr.write(`${message}\n`);
    if (runId !== null) {
      try {
        db.prepare("UPDATE sync_runs SET ended_at = ?, outcome = 'error', error = ? WHERE id = ?").run(now(), message, runId);
      } catch (recordError) {
        process.stderr.write(`${(recordError as Error).message}\n`);
      }
    }
    return 1;
  } finally {
    db.close();
  }
}

/** Reads a required environment variable, or throws a message naming it. */
export function requiredEnv(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`Set ${name}.`);
  return value;
}

/**
 * Reads the path a manifest input names from its environment variable and checks it exists and is
 * the input's kind. There is no default path.
 */
export function requiredInput(env: NodeJS.ProcessEnv, manifest: DataSourceManifest, name: string): string {
  const input = manifest.inputs?.find((i) => i.name === name);
  if (!input) throw new Error(`Unknown input: ${name}`);
  const path = requiredEnv(env, input.env);
  let stats;
  try {
    stats = statSync(path);
  } catch {
    throw new Error(`${input.env} points to ${path}, which doesn't exist.`);
  }
  if (input.kind === 'file' ? !stats.isFile() : !stats.isDirectory()) {
    throw new Error(`${input.env} points to ${path}, which isn't a ${input.kind}.`);
  }
  return path;
}
