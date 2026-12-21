import {
  applyServiceCostSchema, closeMonthsBefore, compareDecimals, lastFullDay, parseDecimal, readServiceCosts, replaceAllowances, replaceMonthCosts, requestJson, serviceAccount, unexpectedAnswer, utcMonth,
} from '@boundarylabs/service-cost-tables';
import type { Allowance, ServiceAccount } from '@boundarylabs/service-cost-tables';
import type { DataSource, DataSourceManifest, Gap } from '@boundarylabs/sqlite-source';
import manifest from '../datasource.json' with { type: 'json' };

const ACCOUNT_URL = 'https://api.hunter.io/v2/account';

/** Hunter's answer identifies a person, so none of it goes in the id. A database holds one account. */
const KEY = { source: 'hunter', account: 'hunter:account' };

/**
 * US dollars a month by plan, billed monthly, before tax. From https://hunter.io/pricing on
 * 2026-12-21. Billed yearly, Starter is $34, Growth $104 and Scale $209 a month. Enterprise has no
 * published price.
 */
export const PLAN_PRICES: Record<string, string> = { free: '0.00', starter: '49.00', growth: '149.00', scale: '299.00' };

export interface HunterCredentials {
  token: string;
}

interface Quota {
  used?: unknown;
  available?: unknown;
}

/** The fields this source uses. The answer also has the holder's name and email, which it never reads. */
interface HunterAccount {
  plan_name?: unknown;
  reset_date?: unknown;
  requests?: { credits?: Quota; searches?: Quota; verifications?: Quota } | null;
}

function allowance(name: string, quota: Quota, plan: string, resetsOn: string | null): Allowance {
  const used = parseDecimal(quota.used);
  const available = parseDecimal(quota.available);
  if (used === null || available === null) throw unexpectedAnswer('Hunter', 'has no credit figures');
  return { name, plan, used: Number(used), available: Number(available), resetsOn };
}

const hunter: DataSource<HunterCredentials, Record<string, never>, ServiceAccount> = {
  manifest: manifest as DataSourceManifest,

  async sync({ db, credentials, fetch: fetchFn = fetch, now = () => new Date() }) {
    applyServiceCostSchema(db);
    const at = now();
    const month = utcMonth(at);
    const answer = (await requestJson(fetchFn, 'Hunter', { url: ACCOUNT_URL, headers: { 'X-API-KEY': credentials.token } })) as { data?: HunterAccount | null } | null;
    const { plan_name: plan, reset_date: reset, requests } = answer?.data ?? {};
    if (typeof plan !== 'string' || !plan.trim()) throw unexpectedAnswer('Hunter', 'has no plan name');
    const resetsOn = typeof reset === 'string' && /^\d{4}-\d{2}-\d{2}/.test(reset) ? reset.slice(0, 10) : null;

    // With one pool of credits, `searches` and `verifications` are views of it, not quotas of their own.
    const quotas = requests?.credits
      ? { credits: requests.credits }
      : { searches: requests?.searches ?? {}, verifications: requests?.verifications ?? {} };
    const allowances = Object.entries(quotas).map(([name, quota]) => allowance(name, quota, plan, resetsOn));

    const price = Object.hasOwn(PLAN_PRICES, plan.trim().toLowerCase()) ? PLAN_PRICES[plan.trim().toLowerCase()] : null;
    const gaps: Gap[] = price === null
      ? [{ message: "Hunter's plan isn't one with a published price we know, so its cost isn't shown.", fix: 'Add the plan to PLAN_PRICES in hunter-to-sqlite.' }]
      : [];

    db.transaction(() => {
      closeMonthsBefore(db, KEY, month);
      // A plan paid for earlier in the month was still paid for after a downgrade.
      const earlier = readServiceCosts(db, { ...KEY, month })[0]?.amount;
      const highest = price !== null && earlier && compareDecimals(earlier, price) > 0 ? earlier : price;
      replaceAllowances(db, KEY, allowances, at);
      replaceMonthCosts(db, {
        ...KEY, month, partial: false, through: lastFullDay(month, at),
        parts: highest === null ? [] : [{ part: 'plan', currency: 'USD', amount: highest, moneySource: 'estimated' }],
      }, at);
    })();
    return { accounts: [serviceAccount(db, KEY, 'Hunter', month)], gaps };
  },
};

export default hunter;
