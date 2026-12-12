import { upsertFinRecurring } from '@boundarylabs/finance-tables';
import type { FinRecurring } from '@boundarylabs/finance-tables';
import { describe, expect, it } from 'vitest';
import { applySchedules, nextOccurrence, planSchedules } from '../recurring.ts';
import { startRun } from '../state.ts';
import { fakeActual } from '../testing/fakeActual.ts';
import { emptyDb, finAccount, NOW } from './helpers.ts';

describe('nextOccurrence', () => {
  it('finds the first date on or after today', () => {
    expect(nextOccurrence('2023-01-15', 'monthly', 1, '2025-02-20')).toBe('2025-03-15');
    expect(nextOccurrence('2023-01-15', 'monthly', 1, '2025-02-15')).toBe('2025-02-15');
    expect(nextOccurrence('2024-02-29', 'yearly', 1, '2025-01-01')).toBe('2025-02-28');
    expect(nextOccurrence('2024-01-31', 'monthly', 3, '2024-02-01')).toBe('2024-04-30');
    expect(nextOccurrence('2025-01-01', 'weekly', 2, '2025-01-10')).toBe('2025-01-15');
    expect(nextOccurrence('2025-01-01', 'daily', 1, '2025-01-10')).toBe('2025-01-10');
    expect(nextOccurrence('2026-01-01', 'monthly', 1, '2025-01-10')).toBe('2026-01-01');
  });
});

const item = (sourceId: string, over: Partial<FinRecurring> = {}): FinRecurring => ({
  source: 'lunchmoney', sourceId, accountSourceId: 'asset:1', payee: 'Example Streaming', amount: -1299, currency: 'USD', categorySourceId: null,
  frequency: 'monthly', interval: 1, startDate: '2023-01-15', endDate: null, extra: {}, ...over,
});

describe('planSchedules', () => {
  function setup() {
    const db = emptyDb([finAccount('asset:1', 'Checking'), finAccount('asset:2', 'Card')]);
    db.prepare("INSERT INTO actual_account_map VALUES ('lunchmoney', 'asset:1', 'budget-1', 'a1', NULL, 0, 0, '2025-02-15')").run();
    for (const r of [
      item('501'),
      item('502', { payee: 'Example Gym', endDate: '2024-12-31' }),
      item('503', { payee: 'Example Rent', accountSourceId: null }),
      item('504', { payee: 'Example Card Fee', accountSourceId: 'asset:2' }),
    ]) upsertFinRecurring(db, r, NOW);
    return db;
  }

  it('plans schedules for mapped items and skips the rest with a reason', async () => {
    const db = setup();
    const plan = await planSchedules(db, fakeActual(), 'budget-1', '2025-02-20');
    expect(plan.create).toEqual([{
      source: 'lunchmoney', sourceId: '501', name: 'Example Streaming (lunchmoney 501)', accountId: 'a1', payeeName: 'Example Streaming', amount: -1299,
      frequency: 'monthly', interval: 1, start: '2025-03-15', endDate: null,
    }]);
    expect(plan.skipped).toEqual([{ sourceId: '502', reason: 'ended' }, { sourceId: '503', reason: 'no-account' }, { sourceId: '504', reason: 'unmapped' }]);
  });

  it('finds schedules by name on a second run', async () => {
    const db = setup();
    const port = fakeActual();
    const runId = startRun(db, 'recurring', 'budget-1', NOW);
    await applySchedules(db, port, 'budget-1', await planSchedules(db, port, 'budget-1', '2025-02-20'), runId);
    expect(db.prepare('SELECT source_id, actual_schedule_id FROM actual_schedule_map').all()).toEqual([{ source_id: '501', actual_schedule_id: port.state.schedules[0].id }]);
    const again = await planSchedules(db, port, 'budget-1', '2025-02-21');
    expect(again.create).toEqual([]);
    expect(again.skipped.map((s) => s.reason)).toEqual(['exists', 'ended', 'no-account', 'unmapped']);
  });
});
