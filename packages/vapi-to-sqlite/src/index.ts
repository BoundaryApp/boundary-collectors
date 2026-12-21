import {
  addDecimals, applyServiceCostSchema, compareDecimals, firstDay, lastDay, lastFullDay, lateChargesPossible, monthsBefore, monthState,
  parseDecimal, readServiceCosts, replaceMonthCosts, requestJson, serviceAccount, subtractDecimals, unexpectedAnswer, utcMonth,
} from '@boundarylabs/service-cost-tables';
import type { ServiceAccount } from '@boundarylabs/service-cost-tables';
import type { DataSource, DataSourceManifest, Gap } from '@boundarylabs/sqlite-source';
import type Database from 'better-sqlite3';
import manifest from '../datasource.json' with { type: 'json' };

const HISTORY_MONTHS = 12;
/** How long Vapi keeps raw call data on its usage-only plan. From https://docs.vapi.ai/billing/pricing-and-success-packages on 2026-12-21. */
const RETENTION_DAYS = 14;

const ANALYTICS_URL = 'https://api.vapi.ai/analytics';

/** Vapi's answer names no organization, so a database holds one. A new key keeps its history. */
const KEY = { source: 'vapi', account: 'vapi:organization' };

export interface VapiCredentials {
  token: string;
}

interface Day {
  day: string;
  cost: string;
  transport: string;
}

/** Creates `vapi_days`. Each sync runs it first. */
export function applyVapiSchema(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS vapi_days (
    account TEXT NOT NULL,
    day TEXT NOT NULL,
    cost TEXT NOT NULL,
    transport TEXT NOT NULL,
    read_at TEXT NOT NULL,
    PRIMARY KEY (account, day)
  )`);
}

const query = (month: string, now: Date) => ({
  name: month,
  table: 'call',
  timeRange: {
    step: 'day',
    start: `${firstDay(month)}T00:00:00.000Z`,
    end: month === utcMonth(now) ? now.toISOString() : `${lastDay(month)}T23:59:59.999Z`,
    timezone: 'UTC',
  },
  operations: [
    { operation: 'sum', column: 'cost', alias: 'cost' },
    { operation: 'sum', column: 'costBreakdown.transport', alias: 'transport' },
  ],
});

/** A sum over no calls may be null. A sum that isn't there at all is an error, never zero. */
function sum(row: Record<string, unknown>, name: string): string {
  const amount = name in row ? parseDecimal(row[name] ?? 0) : null;
  if (amount === null) throw unexpectedAnswer('Vapi', 'has no cost figures');
  return amount;
}

function daysOf(answer: unknown, month: string): Day[] {
  const result = Array.isArray(answer) ? (answer.find((q) => q?.name === month)?.result as unknown) : undefined;
  if (!Array.isArray(result)) throw unexpectedAnswer('Vapi', 'has no call costs');
  const days = new Map<string, Day>();
  for (const row of result as Record<string, unknown>[]) {
    const day = typeof row?.date === 'string' ? row.date.slice(0, 10) : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !day.startsWith(month)) throw unexpectedAnswer('Vapi', 'has a cost without a day in the month asked for');
    const earlier = days.get(day);
    days.set(day, {
      day,
      cost: addDecimals(earlier?.cost ?? '0', sum(row, 'cost')),
      transport: addDecimals(earlier?.transport ?? '0', sum(row, 'transport')),
    });
  }
  return [...days.values()];
}

/** Stores days, keeping a day's earlier reading when it was higher: Vapi deletes old calls. */
function keepDays(db: Database.Database, days: Day[], now: Date): void {
  const stored = db.prepare('SELECT cost FROM vapi_days WHERE account = ? AND day = ?').pluck();
  const write = db.prepare('INSERT OR REPLACE INTO vapi_days (account, day, cost, transport, read_at) VALUES (?, ?, ?, ?, ?)');
  for (const d of days) {
    const before = stored.get(KEY.account, d.day) as string | undefined;
    if (before === undefined || compareDecimals(d.cost, before) >= 0) write.run(KEY.account, d.day, d.cost, d.transport, now.toISOString());
  }
}

const vapi: DataSource<VapiCredentials, Record<string, never>, ServiceAccount> = {
  manifest: manifest as DataSourceManifest,

  async sync({ db, credentials, fetch: fetchFn = fetch, now = () => new Date() }) {
    applyServiceCostSchema(db);
    applyVapiSchema(db);
    const at = now();
    const current = utcMonth(at);
    // Last month while late charges can arrive, and any month since the first reading that wasn't finished.
    const stored = readServiceCosts(db, KEY);
    const months = [current, ...Array.from({ length: HISTORY_MONTHS }, (_, i) => monthsBefore(current, i + 1)).filter(
      (month, i) => (i === 0 && lateChargesPossible(at)) || (stored.length > 0 && month >= stored[0].month && monthState(db, KEY, month) !== 'complete')
    )];
    const gaps: Gap[] = [{ message: "Vapi's figure covers calls only. Chats, plan fees and add-ons aren't in it." }];
    const lastRead = stored.map((r) => r.readAt).sort().at(-1);
    if (lastRead && at.getTime() - Date.parse(lastRead) > RETENTION_DAYS * 86_400_000) {
      gaps.push({ message: `Vapi wasn't read for more than ${RETENTION_DAYS} days before this, so some calls since ${lastRead.slice(0, 10)} may be missing.` });
    }

    // The source's only request. The key can change anything in the organization; this reads sums.
    const answer = await requestJson(fetchFn, 'Vapi', {
      url: ANALYTICS_URL, headers: { Authorization: `Bearer ${credentials.token}` }, body: { queries: months.map((month) => query(month, at)) },
    });
    const days = months.flatMap((month) => daysOf(answer, month));

    db.transaction(() => {
      keepDays(db, days, at);
      const inMonth = db.prepare('SELECT cost, transport FROM vapi_days WHERE account = ? AND substr(day, 1, 7) = ?');
      for (const month of months) {
        const kept = inMonth.all(KEY.account, month) as Pick<Day, 'cost' | 'transport'>[];
        const cost = addDecimals('0', ...kept.map((d) => d.cost));
        const transport = addDecimals('0', ...kept.map((d) => d.transport));
        replaceMonthCosts(db, {
          ...KEY, month, partial: true, through: lastFullDay(month, at),
          parts: [
            { part: 'calls', currency: 'USD', amount: subtractDecimals(cost, transport), moneySource: 'billed' },
            { part: 'transport', currency: 'USD', amount: transport, moneySource: 'billed' },
          ],
        }, at);
      }
    })();
    return {
      accounts: [serviceAccount(db, KEY, 'Vapi', current)],
      gaps,
    };
  },
};

export default vapi;
