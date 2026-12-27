import type Database from 'better-sqlite3';

const SCHEMA_VERSION = '1';

/**
 * Creates the tables every source shares: `meta`, `accounts`, `sync_runs` and `cursors`. Safe to
 * run on every open; a table that exists already is left as it is.
 */
export function applyBaseSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      display_name TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sync_runs (
      id INTEGER PRIMARY KEY,
      source TEXT NOT NULL,
      account TEXT,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      outcome TEXT NOT NULL,
      error TEXT,
      gaps TEXT NOT NULL DEFAULT '[]'
    );
    CREATE TABLE IF NOT EXISTS cursors (
      source TEXT NOT NULL,
      account TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (source, account, key)
    );
  `);
  db.prepare("INSERT INTO meta (key, value) VALUES ('sqlite_source_schema_version', ?) ON CONFLICT(key) DO NOTHING").run(SCHEMA_VERSION);
}
