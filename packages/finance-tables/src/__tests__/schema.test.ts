import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import { applyFinanceSchema } from '../index.ts';

it('applies twice, marks nullability and records the schema version', () => {
  const db = new Database(':memory:');
  applyFinanceSchema(db);
  applyFinanceSchema(db);
  const cols = db.prepare('PRAGMA table_info(fin_transactions)').all() as { name: string; notnull: number }[];
  const col = (n: string) => cols.find((c) => c.name === n)!;
  expect(col('removed_at').notnull).toBe(0);
  expect(col('account_source_id').notnull).toBe(1);
  for (const t of ['fin_accounts', 'fin_categories', 'fin_recurring', 'fin_balances']) {
    expect(db.prepare('SELECT count(*) FROM sqlite_master WHERE name = ?').pluck().get(t)).toBe(1);
  }
  expect(db.prepare("SELECT value FROM meta WHERE key = 'finance_schema_version'").pluck().get()).toBe('1');
});
