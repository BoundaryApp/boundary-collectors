import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { writeRawObjects } from '../rawObjects.ts';

const now = new Date('2026-12-11T00:00:00Z');
const count = (db: Database.Database) => (db.prepare("SELECT count(*) AS n FROM raw WHERE account = 'a'").get() as { n: number }).n;

describe('writeRawObjects', () => {
  it("replaces an account's rows", () => {
    const db = new Database(':memory:');
    writeRawObjects(db, 'raw', 'a', [{ kind: 'k', remoteId: '1', body: {} }, { kind: 'k', remoteId: '2', body: {} }], now);
    writeRawObjects(db, 'raw', 'a', [{ kind: 'k', remoteId: '3', body: {} }], now);
    expect(count(db)).toBe(1);
  });

  it('keeps rows matching a keep prefix', () => {
    const db = new Database(':memory:');
    writeRawObjects(db, 'raw', 'a', [{ kind: 'k', remoteId: 'a:1', body: {} }, { kind: 'k', remoteId: 'b:1', body: {} }], now);
    writeRawObjects(db, 'raw', 'a', [], now, ['a:']);
    expect(db.prepare('SELECT remote_id FROM raw').pluck().all()).toEqual(['a:1']);
  });

  it('refuses an invalid table name', () => {
    expect(() => writeRawObjects(new Database(':memory:'), 'x; drop', 'a', [], now)).toThrow('Invalid table name');
  });
});
