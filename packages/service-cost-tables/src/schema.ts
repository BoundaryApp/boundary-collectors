import { applyBaseSchema } from '@boundarylabs/sqlite-source';
import type Database from 'better-sqlite3';

export const SERVICE_COST_SCHEMA_VERSION = '1';

/**
 * Creates the shared service cost tables after the base tables. Safe to run on every open. A change
 * to these tables is a migration keyed on `meta.service_cost_schema_version`.
 */
export function applyServiceCostSchema(db: Database.Database): void {
  applyBaseSchema(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS service_costs (
      source TEXT NOT NULL,
      account TEXT NOT NULL,
      month TEXT NOT NULL,
      part TEXT NOT NULL,
      currency TEXT NOT NULL,
      amount TEXT NOT NULL,
      money_source TEXT NOT NULL CHECK (money_source IN ('billed', 'estimated', 'fixed')),
      partial INTEGER NOT NULL CHECK (partial IN (0, 1)),
      through TEXT,
      read_at TEXT NOT NULL,
      PRIMARY KEY (source, account, month, part, currency)
    );
    CREATE TABLE IF NOT EXISTS service_allowances (
      source TEXT NOT NULL,
      account TEXT NOT NULL,
      name TEXT NOT NULL,
      plan TEXT,
      used REAL NOT NULL,
      available REAL NOT NULL,
      resets_on TEXT,
      read_at TEXT NOT NULL,
      PRIMARY KEY (source, account, name)
    );
    CREATE TABLE IF NOT EXISTS service_counts (
      source TEXT NOT NULL,
      account TEXT NOT NULL,
      day TEXT NOT NULL,
      name TEXT NOT NULL,
      value INTEGER NOT NULL,
      read_at TEXT NOT NULL,
      PRIMARY KEY (source, account, day, name)
    );
  `);
  db.prepare("INSERT INTO meta (key, value) VALUES ('service_cost_schema_version', ?) ON CONFLICT(key) DO NOTHING").run(SERVICE_COST_SCHEMA_VERSION);
}
