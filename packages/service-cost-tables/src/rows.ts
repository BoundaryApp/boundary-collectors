import type { SourceAccount } from '@boundarylabs/sqlite-source';
import type Database from 'better-sqlite3';
import { addDecimals } from './decimal.ts';
import { lastDay } from './months.ts';

/** infra-schema's words: charged by the vendor, worked out from published prices, or typed in. */
export type MoneySource = 'billed' | 'estimated' | 'fixed';

/** Whose rows: the source's manifest id and the `accounts.id` its sync reports. */
export interface ServiceKey {
  source: string;
  account: string;
}

export interface CostPart {
  /** A line of the bill, such as `numbers`. A month's parts add up to its total. */
  part: string;
  /** ISO 4217, upper case. */
  currency: string;
  /** Decimal text in whole currency units: `1.15` is one dollar fifteen. */
  amount: string;
  moneySource: MoneySource;
}

export interface MonthCosts extends ServiceKey {
  month: string;
  /** True when the amounts leave something out, not when the month is unfinished. */
  partial: boolean;
  /** The last full day the amounts cover, or null when the month's first day isn't over. */
  through: string | null;
  parts: CostPart[];
}

export interface ServiceCost extends ServiceKey, CostPart {
  month: string;
  partial: boolean;
  through: string | null;
  readAt: string;
}

export interface Allowance {
  name: string;
  plan: string | null;
  used: number;
  available: number;
  resetsOn: string | null;
}

/**
 * Replaces every part of one account's month, so a part or currency the vendor stopped reporting
 * doesn't linger. No parts leaves the month without a figure. Opens no transaction: call it inside
 * the sync's own.
 */
export function replaceMonthCosts(db: Database.Database, costs: MonthCosts, now: Date): void {
  db.prepare('DELETE FROM service_costs WHERE source = ? AND account = ? AND month = ?').run(costs.source, costs.account, costs.month);
  const insert = db.prepare(
    `INSERT INTO service_costs (source, account, month, part, currency, amount, money_source, partial, through, read_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const p of costs.parts) {
    insert.run(costs.source, costs.account, costs.month, p.part, p.currency, p.amount, p.moneySource, costs.partial ? 1 : 0, costs.through, now.toISOString());
  }
}

/** Cost rows ordered by source, account, month and part. */
export function readServiceCosts(db: Database.Database, filter: Partial<ServiceKey> & { month?: string } = {}): ServiceCost[] {
  const rows = db.prepare(
    `SELECT source, account, month, part, currency, amount, money_source AS moneySource, partial, through, read_at AS readAt
     FROM service_costs
     WHERE (@source IS NULL OR source = @source) AND (@account IS NULL OR account = @account) AND (@month IS NULL OR month = @month)
     ORDER BY source, account, month, part, currency`
  ).all({ source: filter.source ?? null, account: filter.account ?? null, month: filter.month ?? null }) as (Omit<ServiceCost, 'partial'> & { partial: number })[];
  return rows.map((r) => ({ ...r, partial: r.partial === 1 }));
}

/** `missing` with no rows for the month, `complete` once they cover its last day, else `open`. */
export function monthState(db: Database.Database, key: ServiceKey, month: string): 'missing' | 'open' | 'complete' {
  const rows = readServiceCosts(db, { ...key, month });
  if (!rows.length) return 'missing';
  return rows.every((r) => r.through === lastDay(month)) ? 'complete' : 'open';
}

/**
 * Marks an account's months before `month` as covered to their last day. For a price that holds for
 * a whole month, such as a plan's, where the vendor can't be asked about the past. Leaves `read_at`.
 */
export function closeMonthsBefore(db: Database.Database, key: ServiceKey, month: string): void {
  const close = db.prepare('UPDATE service_costs SET through = ? WHERE source = ? AND account = ? AND month = ?');
  for (const m of new Set(readServiceCosts(db, key).map((r) => r.month))) if (m < month) close.run(lastDay(m), key.source, key.account, m);
}

/** Replaces one account's allowances. Opens no transaction. */
export function replaceAllowances(db: Database.Database, key: ServiceKey, allowances: Allowance[], now: Date): void {
  db.prepare('DELETE FROM service_allowances WHERE source = ? AND account = ?').run(key.source, key.account);
  const insert = db.prepare(
    'INSERT INTO service_allowances (source, account, name, plan, used, available, resets_on, read_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  for (const a of allowances) insert.run(key.source, key.account, a.name, a.plan, a.used, a.available, a.resetsOn, now.toISOString());
}

/** Records a day's count. A second reading the same day keeps the higher value. */
export function recordPeakCount(db: Database.Database, key: ServiceKey, count: { day: string; name: string; value: number }, now: Date): void {
  db.prepare(
    `INSERT INTO service_counts (source, account, day, name, value, read_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(source, account, day, name) DO UPDATE SET value = max(value, excluded.value), read_at = excluded.read_at`
  ).run(key.source, key.account, count.day, count.name, count.value, now.toISOString());
}

/** The highest count recorded in a month, or null when there is none. */
export function peakCount(db: Database.Database, key: ServiceKey, name: string, month: string): number | null {
  return db.prepare('SELECT max(value) FROM service_counts WHERE source = ? AND account = ? AND name = ? AND substr(day, 1, 7) = ?')
    .pluck().get(key.source, key.account, name, month) as number | null;
}

/** A sync result's account with infra-schema's `AccountCost` fields. */
export interface ServiceAccount extends SourceAccount {
  provider: string;
  month: string;
  monthToDate: { currency: string; amount: number; source: MoneySource }[] | null;
  partial: boolean;
}

/** Sums an account's rows for `month` by currency and money source. `monthToDate` is null with no rows. */
export function serviceAccount(db: Database.Database, key: ServiceKey, displayName: string, month: string): ServiceAccount {
  const rows = readServiceCosts(db, { ...key, month });
  const sums = new Map<string, { currency: string; amount: string; source: MoneySource }>();
  for (const r of rows) {
    const id = `${r.currency} ${r.moneySource}`;
    sums.set(id, { currency: r.currency, amount: addDecimals(sums.get(id)?.amount ?? '0', r.amount), source: r.moneySource });
  }
  return {
    account: key.account,
    displayName,
    provider: key.source,
    month,
    monthToDate: rows.length ? [...sums.values()].map((s) => ({ ...s, amount: Number(s.amount) })) : null,
    partial: rows.some((r) => r.partial),
  };
}
