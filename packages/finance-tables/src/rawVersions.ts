import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';

const TABLE_NAME = /^[a-z][a-z0-9_]*$/;

/** JSON with object keys sorted at every depth, so the same object always gives the same text. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, (v as Record<string, unknown>)[k]]))
      : v
  );
}

/**
 * Appends each object to a source's raw table when it differs from the latest stored version of
 * the same (account, kind, remote id). Nothing is ever deleted, so every version a provider
 * returned stays. Returns the number of rows appended.
 */
export function writeRawVersions(
  db: Database.Database,
  table: string,
  account: string,
  objects: { kind: string; remoteId: string; body: unknown }[],
  now: Date
): number {
  if (!TABLE_NAME.test(table)) throw new Error(`Invalid table name: ${table}`);
  db.exec(`CREATE TABLE IF NOT EXISTS ${table} (
    seq INTEGER PRIMARY KEY,
    account TEXT NOT NULL, kind TEXT NOT NULL, remote_id TEXT NOT NULL,
    digest TEXT NOT NULL, body TEXT NOT NULL, fetched_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS ${table}_object ON ${table} (account, kind, remote_id, seq)`);
  const latest = db.prepare(`SELECT digest FROM ${table} WHERE account = ? AND kind = ? AND remote_id = ? ORDER BY seq DESC LIMIT 1`).pluck();
  const insert = db.prepare(`INSERT INTO ${table} (account, kind, remote_id, digest, body, fetched_at) VALUES (?, ?, ?, ?, ?, ?)`);
  let appended = 0;
  db.transaction(() => {
    for (const o of objects) {
      const body = canonicalJson(o.body);
      const digest = createHash('sha256').update(body).digest('hex');
      if (latest.get(account, o.kind, o.remoteId) === digest) continue;
      insert.run(account, o.kind, o.remoteId, digest, body, now.toISOString());
      appended++;
    }
  })();
  return appended;
}
