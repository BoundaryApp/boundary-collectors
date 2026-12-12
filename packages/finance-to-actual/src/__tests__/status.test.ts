import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import { applyActualSchema, finishRun, logEvent, startRun } from '../state.ts';
import { statusText } from '../status.ts';

function seeded() {
  const db = new Database(':memory:');
  applyActualSchema(db);
  for (let i = 1; i <= 12; i++) {
    const at = new Date(Date.UTC(2025, 0, i));
    const id = startRun(db, 'sync', 'budget-1', at);
    finishRun(db, id, i === 12 ? 'error' : 'ok', { added: i }, i === 12 ? 'Actual refused the batch' : null, at);
  }
  logEvent(db, 12, { level: 'error', kind: 'add', source: 'lunchmoney', sourceId: '1001', message: 'Actual refused the batch' });
  return db;
}

it('lists the last 10 runs, newest first', () => {
  const lines = statusText(seeded()).trim().split('\n');
  expect(lines).toHaveLength(10);
  expect(lines[0]).toMatch(/^#12 2025-01-12T00:00:00.000Z sync error added=12 — Actual refused the batch$/);
  expect(lines[9]).toMatch(/^#3 /);
});

it('lists one run with its events', () => {
  const text = statusText(seeded(), 12);
  expect(text).toContain('#12 2025-01-12T00:00:00.000Z sync error');
  expect(text).toContain('error add lunchmoney:1001: Actual refused the batch');
  expect(statusText(seeded(), 99)).toBe('No run 99.\n');
});

it('says so when there are no runs', () => {
  const db = new Database(':memory:');
  applyActualSchema(db);
  expect(statusText(db)).toBe('No runs yet.\n');
});
