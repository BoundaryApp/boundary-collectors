import { readFinRecurring } from '@boundarylabs/finance-tables';
import type { FinRecurring } from '@boundarylabs/finance-tables';
import type Database from 'better-sqlite3';
import { currentMapping, mappingKey } from './mapping.ts';
import type { ActualPort, NewActualSchedule } from './port.ts';

export type ScheduleSkip = 'ended' | 'no-account' | 'unmapped' | 'unsupported' | 'exists';
export type PlannedSchedule = NewActualSchedule & { source: string; sourceId: string };

export interface SchedulePlan {
  create: PlannedSchedule[];
  skipped: { sourceId: string; reason: ScheduleSkip }[];
}

const FREQUENCIES = new Set(['daily', 'weekly', 'monthly', 'yearly']);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const parse = (s: string) => new Date(`${s}T00:00:00Z`);

/** `start` plus n months, on the same day of the month or the month's last day when it is shorter. */
function addMonths(start: string, n: number): string {
  const s = parse(start);
  const target = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + n, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(s.getUTCDate(), last));
  return iso(target);
}

/** The first date of the series (start, then every `interval` units) on or after `today`. */
export function nextOccurrence(start: string, frequency: FinRecurring['frequency'], interval: number, today: string): string {
  if (start >= today) return start;
  const step = Math.max(1, interval);
  if (frequency === 'daily' || frequency === 'weekly') {
    const days = step * (frequency === 'weekly' ? 7 : 1);
    const elapsed = Math.round((parse(today).getTime() - parse(start).getTime()) / 86_400_000);
    const d = parse(start);
    d.setUTCDate(d.getUTCDate() + Math.ceil(elapsed / days) * days);
    return iso(d);
  }
  const months = step * (frequency === 'yearly' ? 12 : 1);
  const s = parse(start);
  const t = parse(today);
  let k = Math.max(0, Math.floor(((t.getUTCFullYear() - s.getUTCFullYear()) * 12 + t.getUTCMonth() - s.getUTCMonth()) / months) - 1);
  while (addMonths(start, k * months) < today) k++;
  return addMonths(start, k * months);
}

export const scheduleName = (r: FinRecurring) => `${r.payee} (${r.source} ${r.sourceId})`;

/**
 * A schedule for each live recurring item on a mapped account, starting at its next occurrence so
 * Actual shows no missed dates. Items that ended, have no or an unmapped account, have a frequency
 * Actual cannot express, or already have a schedule of the same name are listed with the reason.
 */
export async function planSchedules(db: Database.Database, port: ActualPort, budgetId: string, today: string): Promise<SchedulePlan> {
  const mapping = currentMapping(db, budgetId);
  const existing = new Set((await port.schedules()).map((s) => s.name));
  const plan: SchedulePlan = { create: [], skipped: [] };
  for (const r of readFinRecurring(db).filter((x) => !x.removedAt)) {
    const skip = (reason: ScheduleSkip) => plan.skipped.push({ sourceId: r.sourceId, reason });
    const name = scheduleName(r);
    const m = r.accountSourceId === null ? undefined : mapping.get(mappingKey(r.source, r.accountSourceId));
    if (existing.has(name)) skip('exists');
    else if (r.endDate !== null && r.endDate < today) skip('ended');
    else if (r.accountSourceId === null) skip('no-account');
    else if (!m || m.skipped || !m.actualAccountId) skip('unmapped');
    else if (!FREQUENCIES.has(r.frequency) || r.interval < 1) skip('unsupported');
    else {
      plan.create.push({
        source: r.source, sourceId: r.sourceId, name, accountId: m.actualAccountId, payeeName: r.payee, amount: r.amount,
        frequency: r.frequency, interval: r.interval, start: nextOccurrence(r.startDate, r.frequency, r.interval, today), endDate: r.endDate,
      });
    }
  }
  return plan;
}

/** Creates the planned schedules and records each in `actual_schedule_map`. */
export async function applySchedules(db: Database.Database, port: ActualPort, budgetId: string, plan: SchedulePlan, runId: number): Promise<void> {
  const record = db.prepare(
    `INSERT INTO actual_schedule_map (source, source_id, budget_id, actual_schedule_id, run_id) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (source, source_id, budget_id) DO UPDATE SET actual_schedule_id = excluded.actual_schedule_id, run_id = excluded.run_id`
  );
  for (const { source, sourceId, ...schedule } of plan.create) {
    const id = await port.createSchedule(schedule);
    record.run(source, sourceId, budgetId, id, runId);
  }
}
