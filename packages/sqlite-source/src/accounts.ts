import type Database from 'better-sqlite3';

/** Inserts an account, or updates its display name. */
export function upsertAccount(db: Database.Database, account: { id: string; provider: string; displayName: string }): void {
  db.prepare(
    `INSERT INTO accounts (id, provider, display_name) VALUES (@id, @provider, @displayName)
     ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name`
  ).run(account);
}
