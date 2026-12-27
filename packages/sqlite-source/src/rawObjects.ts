import type Database from 'better-sqlite3';

const TABLE_NAME = /^[a-z][a-z0-9_]*$/;

/**
 * Replaces one account's raw API objects in a source's own table, creating the table if needed.
 * Rows whose remote id matches a `keep` entry are left in place: an entry ending in `:` matches every
 * remote id it starts, any other entry matches one remote id exactly.
 */
export function writeRawObjects(
  db: Database.Database,
  table: string,
  account: string,
  objects: { kind: string; remoteId: string; body: unknown }[],
  now: Date,
  keep: string[] = []
): void {
  if (!TABLE_NAME.test(table)) throw new Error(`Invalid table name: ${table}`);
  db.exec(`CREATE TABLE IF NOT EXISTS ${table} (
    account TEXT NOT NULL, kind TEXT NOT NULL, remote_id TEXT NOT NULL, body TEXT NOT NULL, fetched_at TEXT NOT NULL,
    PRIMARY KEY (account, kind, remote_id))`);
  db.transaction(() => {
    db.prepare(
      `DELETE FROM ${table} WHERE account = ?
         AND NOT EXISTS (SELECT 1 FROM json_each(?) WHERE (remote_id = value OR (substr(value, -1) = ':' AND substr(remote_id, 1, length(value)) = value)))`
    ).run(account, JSON.stringify(keep));
    const insert = db.prepare(`INSERT OR REPLACE INTO ${table} VALUES (?, ?, ?, ?, ?)`);
    for (const o of objects) insert.run(account, o.kind, o.remoteId, JSON.stringify(o.body), now.toISOString());
  })();
}
