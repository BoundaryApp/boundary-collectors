import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applyBaseSchema } from '../schema.ts';

const master = (db: Database.Database) => db.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY name').all();

describe('applyBaseSchema', () => {
  it('creates the base tables', () => {
    const db = new Database(':memory:');
    applyBaseSchema(db);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").pluck().all()).toEqual(['accounts', 'cursors', 'meta', 'sync_runs']);
    expect(db.prepare("SELECT value FROM meta WHERE key = 'sqlite_source_schema_version'").pluck().get()).toBe('1');
  });

  it('is idempotent', () => {
    const db = new Database(':memory:');
    applyBaseSchema(db);
    const once = master(db);
    applyBaseSchema(db);
    expect(master(db)).toEqual(once);
    expect(db.prepare('SELECT count(*) FROM meta').pluck().get()).toBe(1);
  });

  it('keeps a newer version value', () => {
    const db = new Database(':memory:');
    db.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta VALUES ('sqlite_source_schema_version', '2')");
    applyBaseSchema(db);
    expect(db.prepare("SELECT value FROM meta WHERE key = 'sqlite_source_schema_version'").pluck().get()).toBe('2');
  });
});
