import { applyBaseSchema } from '@boundarylabs/sqlite-source';
import type Database from 'better-sqlite3';

export const FINANCE_SCHEMA_VERSION = '1';

/**
 * Creates the shared finance tables after the base tables. Safe to run on every open. A change to
 * these tables is a migration keyed on `meta.finance_schema_version`.
 */
export function applyFinanceSchema(db: Database.Database): void {
  applyBaseSchema(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS fin_accounts (
      source TEXT NOT NULL,
      source_id TEXT NOT NULL,
      account TEXT NOT NULL,
      name TEXT NOT NULL,
      institution TEXT,
      kind TEXT NOT NULL CHECK (kind IN ('asset', 'liability')),
      subtype TEXT,
      currency TEXT NOT NULL,
      mask TEXT,
      opened_on TEXT,
      closed_on TEXT,
      excluded_from_totals INTEGER NOT NULL,
      extra TEXT NOT NULL,
      first_seen_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (source, source_id)
    );
    CREATE TABLE IF NOT EXISTS fin_categories (
      source TEXT NOT NULL,
      source_id TEXT NOT NULL,
      name TEXT NOT NULL,
      group_name TEXT,
      is_income INTEGER NOT NULL,
      archived INTEGER NOT NULL,
      extra TEXT NOT NULL,
      first_seen_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (source, source_id)
    );
    CREATE TABLE IF NOT EXISTS fin_transactions (
      source TEXT NOT NULL,
      source_id TEXT NOT NULL,
      account_source_id TEXT NOT NULL,
      date TEXT NOT NULL,
      amount INTEGER NOT NULL,
      currency TEXT NOT NULL,
      base_amount INTEGER,
      base_currency TEXT,
      payee TEXT NOT NULL,
      original_payee TEXT,
      notes TEXT,
      category_source_id TEXT,
      status TEXT NOT NULL CHECK (status IN ('cleared', 'uncleared', 'pending')),
      parent_source_id TEXT,
      group_source_id TEXT,
      tags TEXT NOT NULL,
      extra TEXT NOT NULL,
      first_seen_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      removed_at TEXT,
      PRIMARY KEY (source, source_id)
    );
    CREATE INDEX IF NOT EXISTS fin_transactions_date ON fin_transactions (source, date);
    CREATE TABLE IF NOT EXISTS fin_recurring (
      source TEXT NOT NULL,
      source_id TEXT NOT NULL,
      account_source_id TEXT,
      payee TEXT NOT NULL,
      amount INTEGER NOT NULL,
      currency TEXT NOT NULL,
      category_source_id TEXT,
      frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly', 'yearly')),
      interval INTEGER NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT,
      extra TEXT NOT NULL,
      first_seen_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      removed_at TEXT,
      PRIMARY KEY (source, source_id)
    );
    CREATE TABLE IF NOT EXISTS fin_balances (
      source TEXT NOT NULL,
      account_source_id TEXT NOT NULL,
      as_of TEXT NOT NULL,
      balance INTEGER NOT NULL,
      currency TEXT NOT NULL,
      PRIMARY KEY (source, account_source_id, as_of)
    );
  `);
  db.prepare("INSERT INTO meta (key, value) VALUES ('finance_schema_version', ?) ON CONFLICT(key) DO NOTHING").run(FINANCE_SCHEMA_VERSION);
}
