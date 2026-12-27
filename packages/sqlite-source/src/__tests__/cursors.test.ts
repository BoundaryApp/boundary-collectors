import { describe, expect, it } from 'vitest';
import { readCursor, writeCursor } from '../cursors.ts';
import { memoryDb } from './helpers.ts';

const key = { source: 'fake', account: 'fake:a', key: 'plays' };

describe('cursors', () => {
  it('returns null when unset', () => {
    expect(readCursor(memoryDb(), key)).toBeNull();
  });

  it('writes and replaces a cursor', () => {
    const db = memoryDb();
    writeCursor(db, { ...key, value: 'v1' }, new Date('2026-12-01T00:00:00Z'));
    writeCursor(db, { ...key, value: 'v2' }, new Date('2026-12-02T00:00:00Z'));
    expect(readCursor(db, key)).toBe('v2');
    expect(db.prepare('SELECT updated_at FROM cursors').pluck().all()).toEqual(['2026-12-02T00:00:00.000Z']);
  });

  it('keys by source, account and key', () => {
    const db = memoryDb();
    writeCursor(db, { ...key, value: 'a' }, new Date());
    writeCursor(db, { ...key, account: 'fake:b', value: 'b' }, new Date());
    expect(readCursor(db, key)).toBe('a');
    expect(readCursor(db, { ...key, account: 'fake:b' })).toBe('b');
  });

  it('rolls back a cursor written in a failed transaction', () => {
    const db = memoryDb();
    db.exec('CREATE TABLE plays (id TEXT PRIMARY KEY)');
    expect(() =>
      db.transaction(() => {
        db.prepare("INSERT INTO plays VALUES ('p1')").run();
        writeCursor(db, { ...key, value: 'p1' }, new Date());
        throw new Error('x');
      })()
    ).toThrow('x');
    expect(readCursor(db, key)).toBeNull();
    expect(db.prepare('SELECT count(*) FROM plays').pluck().get()).toBe(0);
  });
});
