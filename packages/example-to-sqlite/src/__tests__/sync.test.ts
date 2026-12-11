import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyBaseSchema, readCursor } from '@boundarylabs/sqlite-source';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import example from '../index.ts';

const SYNTHETIC = join(import.meta.dirname, '../../synthetic-data/entries.json');
const ACCOUNT = 'example:ada.lovelace@example.com';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'example-'));
  const file = join(dir, 'entries.json');
  copyFileSync(SYNTHETIC, file);
  const db = new Database(':memory:');
  applyBaseSchema(db);
  return { db, file };
}

const sync = (db: Database.Database, file: string, at = '2026-02-01T00:00:00Z') =>
  example.sync({ db, credentials: {}, options: { export: file }, log: () => {}, now: () => new Date(at) });

describe('example sync', () => {
  it('reads every entry on the first sync and moves the cursor to the latest', async () => {
    const { db, file } = setup();
    const result = await sync(db, file);
    expect(result.accounts).toEqual([{ account: ACCOUNT, displayName: 'Ada Lovelace (synthetic)' }]);
    expect(db.prepare('SELECT id FROM example_entries ORDER BY at').pluck().all()).toEqual(['e1', 'e2', 'e3']);
    expect(readCursor(db, { source: 'example', account: ACCOUNT, key: 'entries' })).toBe('2026-01-05T18:15:00Z');
  });

  it('reads only entries after the cursor on the next sync', async () => {
    const { db, file } = setup();
    await sync(db, file);
    const data = JSON.parse(readFileSync(file, 'utf8'));
    data.entries[0].title = 'Changed after the first sync';
    data.entries.push({ id: 'e4', at: '2026-01-07T08:00:00Z', title: 'Wrote to Mary Somerville' });
    writeFileSync(file, JSON.stringify(data));
    await sync(db, file, '2026-02-02T00:00:00Z');
    const rows = db.prepare('SELECT id, title, synced_at FROM example_entries ORDER BY at').all() as { id: string; title: string; synced_at: string }[];
    expect(rows.map((r) => r.id)).toEqual(['e1', 'e2', 'e3', 'e4']);
    expect(rows[0].title).toBe('Tea with Grace Hopper');
    expect(rows[3].synced_at).toBe('2026-02-02T00:00:00.000Z');
    expect(readCursor(db, { source: 'example', account: ACCOUNT, key: 'entries' })).toBe('2026-01-07T08:00:00Z');
  });

  it('leaves the cursor alone when there is nothing new', async () => {
    const { db, file } = setup();
    await sync(db, file);
    await sync(db, file, '2026-02-03T00:00:00Z');
    const updated = db.prepare('SELECT updated_at FROM cursors').pluck().get();
    expect(updated).toBe('2026-02-01T00:00:00.000Z');
  });
});
