import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import { applyActualSchema, finishRun, logEvent, startRun } from '../state.ts';

it('applies twice and creates the six tables', () => {
  const db = new Database(':memory:');
  applyActualSchema(db);
  applyActualSchema(db);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'actual_%' ORDER BY name").pluck().all();
  expect(tables).toEqual(['actual_account_map', 'actual_balance_adjustments', 'actual_events', 'actual_imported', 'actual_runs', 'actual_schedule_map']);
});

it('records a run from start to finish, with its events', () => {
  const db = new Database(':memory:');
  applyActualSchema(db);
  const id = startRun(db, 'sync', 'budget-1', new Date('2025-02-15T12:00:00Z'));
  logEvent(db, id, { level: 'warn', kind: 'balance', source: 'lunchmoney', sourceId: 'asset:1', message: 'differs by 1.00' });
  finishRun(db, id, 'ok', { added: 3 }, null, new Date('2025-02-15T12:01:00Z'));
  expect(db.prepare('SELECT command, budget_id, outcome, counts, ended_at, error FROM actual_runs WHERE id = ?').get(id)).toEqual({
    command: 'sync', budget_id: 'budget-1', outcome: 'ok', counts: '{"added":3}', ended_at: '2025-02-15T12:01:00.000Z', error: null,
  });
  expect(db.prepare('SELECT level, kind, source_id, actual_id FROM actual_events').all()).toEqual([{ level: 'warn', kind: 'balance', source_id: 'asset:1', actual_id: null }]);
});
