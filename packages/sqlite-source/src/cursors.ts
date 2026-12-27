import type Database from 'better-sqlite3';

export interface CursorKey {
  source: string;
  account: string;
  key: string;
}

/** Where a source's last sync of an account stopped, or null before its first. */
export function readCursor(db: Database.Database, cursor: CursorKey): string | null {
  const value = db.prepare('SELECT value FROM cursors WHERE source = ? AND account = ? AND key = ?').pluck().get(cursor.source, cursor.account, cursor.key);
  return (value as string | undefined) ?? null;
}

/**
 * Records where a sync stopped. Opens no transaction: write the new rows and the cursor inside one
 * `db.transaction`, so a sync that fails leaves the cursor where it was.
 */
export function writeCursor(db: Database.Database, cursor: CursorKey & { value: string }, now: Date): void {
  db.prepare(
    `INSERT INTO cursors (source, account, key, value, updated_at) VALUES (@source, @account, @key, @value, @at)
     ON CONFLICT(source, account, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run({ ...cursor, at: now.toISOString() });
}
