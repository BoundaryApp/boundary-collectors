import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import { writeRawVersions } from '../index.ts';

it('appends only when an object changes, and keeps every version', () => {
  const db = new Database(':memory:');
  const now = new Date('2025-02-01T00:00:00Z');
  const o = (body: unknown) => [{ kind: 'transaction', remoteId: '1', body }];
  expect(writeRawVersions(db, 'lm_raw', 'lm:1', o({ a: 1, b: { c: 2, d: 3 } }), now)).toBe(1);
  expect(writeRawVersions(db, 'lm_raw', 'lm:1', o({ a: 1, b: { c: 2, d: 3 } }), now)).toBe(0);
  expect(writeRawVersions(db, 'lm_raw', 'lm:1', o({ b: { d: 3, c: 2 }, a: 1 }), now)).toBe(0);
  expect(writeRawVersions(db, 'lm_raw', 'lm:1', o({ a: 2, b: { c: 2, d: 3 } }), new Date('2025-02-02T00:00:00Z'))).toBe(1);
  const rows = db.prepare('SELECT body FROM lm_raw ORDER BY fetched_at').pluck().all() as string[];
  expect(rows.map((r) => JSON.parse(r).a)).toEqual([1, 2]);
  // Changing back to the first version is a new version too.
  expect(writeRawVersions(db, 'lm_raw', 'lm:1', o({ a: 1, b: { c: 2, d: 3 } }), new Date('2025-02-03T00:00:00Z'))).toBe(1);
  expect(db.prepare('SELECT count(*) FROM lm_raw').pluck().get()).toBe(3);
});

it('refuses an unsafe table name', () => {
  expect(() => writeRawVersions(new Database(':memory:'), 'x; DROP', 'a', [], new Date())).toThrow('Invalid table name');
});
