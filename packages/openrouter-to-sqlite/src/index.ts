import {
  applyServiceCostSchema, compareDecimals, lastFullDay, lateChargesPossible, monthsBefore, monthState, multiplyDecimals, parseDecimal,
  readServiceCosts, replaceMonthCosts, requestJson, serviceAccount, subtractDecimals, unexpectedAnswer, utcMonth,
} from '@boundarylabs/service-cost-tables';
import type { CostPart, ServiceAccount } from '@boundarylabs/service-cost-tables';
import { readCursor, tokenFingerprint, writeCursor } from '@boundarylabs/sqlite-source';
import type { DataSource, DataSourceManifest, Gap } from '@boundarylabs/sqlite-source';
import manifest from '../datasource.json' with { type: 'json' };

const KEY_URL = 'https://openrouter.ai/api/v1/key';

/**
 * What OpenRouter adds to a card purchase of credits on its pay-as-you-go plan. No API field reports
 * it. From https://openrouter.ai/docs/faq on 2026-12-21, which also gives a minimum of $0.80 a purchase.
 */
export const PURCHASE_FEE_RATE = '0.055';

/** Differences this small, in dollars, are rounding. */
const ROUNDING = '0.000001';

export interface OpenRouterCredentials {
  token: string;
}

const costParts = (usage: string): CostPart[] => [
  { part: 'usage', currency: 'USD', amount: usage, moneySource: 'billed' },
  { part: 'fee', currency: 'USD', amount: multiplyDecimals(usage, PURCHASE_FEE_RATE), moneySource: 'estimated' },
];

const monthName = (month: string): string =>
  new Date(`${month}-01T00:00:00Z`).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

const openrouter: DataSource<OpenRouterCredentials, Record<string, never>, ServiceAccount> = {
  manifest: manifest as DataSourceManifest,

  async sync({ db, credentials, fetch: fetchFn = fetch, now = () => new Date() }) {
    applyServiceCostSchema(db);
    const at = now();
    const month = utcMonth(at);
    const answer = (await requestJson(fetchFn, 'OpenRouter', {
      url: KEY_URL, headers: { Authorization: `Bearer ${credentials.token}` },
    })) as { data?: { usage?: unknown; usage_monthly?: unknown } | null } | null;
    // A reading that straddles midnight on the 1st could put one month's figures under the other.
    if (utcMonth(now()) !== month) throw new Error('The month ended while OpenRouter was being read. The next sync will read it again.');
    const total = parseDecimal(answer?.data?.usage);
    const thisMonth = parseDecimal(answer?.data?.usage_monthly);
    if (total === null || thisMonth === null) throw unexpectedAnswer('OpenRouter', 'has no usage figures');

    const key = { source: 'openrouter', account: tokenFingerprint('openrouter', credentials.token) };
    const startOf = (m: string) => ({ ...key, key: `month_start:${m}` });
    const monthStart = subtractDecimals(total, thisMonth);
    const gaps: Gap[] = [];

    db.transaction(() => {
      const previous = monthsBefore(month, 1);
      const wasOpen = monthState(db, key, previous) !== 'complete';
      const previousStart = readCursor(db, startOf(previous));
      if (previousStart === null) {
        const last = readServiceCosts(db, key).map((r) => r.month).filter((m) => m < previous).at(-1);
        if (last) gaps.push({ message: `OpenRouter wasn't read in ${monthName(previous)}, so that month has no figure and ${monthName(last)} stops at its last reading.` });
      } else if (lateChargesPossible(at) || wasOpen) {
        const spent = subtractDecimals(monthStart, previousStart);
        const lastRead = readServiceCosts(db, { ...key, month: previous }).find((r) => r.part === 'usage')?.amount;
        const atLeast = wasOpen && lastRead ? lastRead : '0';
        // Spending only grows, so a lower result means the vendor's two figures disagree for now.
        if (compareDecimals(spent, subtractDecimals(atLeast, ROUNDING)) < 0) {
          gaps.push({ message: `OpenRouter's figures don't add up for ${monthName(previous)} yet, so it stays at its last reading.` });
        } else {
          replaceMonthCosts(db, {
            ...key, month: previous, partial: false, through: lastFullDay(previous, at), parts: costParts(compareDecimals(spent, '0') < 0 ? '0.00' : spent),
          }, at);
        }
      }
      writeCursor(db, { ...startOf(month), value: monthStart }, at);
      replaceMonthCosts(db, { ...key, month, partial: false, through: lastFullDay(month, at), parts: costParts(thisMonth) }, at);
    })();
    return { accounts: [serviceAccount(db, key, 'OpenRouter', month)], gaps };
  },
};

export default openrouter;
