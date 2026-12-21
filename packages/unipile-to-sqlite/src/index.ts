import {
  applyServiceCostSchema, closeMonthsBefore, lastFullDay, multiplyDecimals, peakCount, recordPeakCount, replaceMonthCosts, requestJson, serviceAccount,
  unexpectedAnswer, utcDay, utcMonth,
} from '@boundarylabs/service-cost-tables';
import type { ServiceAccount } from '@boundarylabs/service-cost-tables';
import { requiredEnv } from '@boundarylabs/sqlite-source';
import type { DataSource, DataSourceManifest } from '@boundarylabs/sqlite-source';
import manifest from '../datasource.json' with { type: 'json' };

const MAX_PAGES = 1000;

/** The answer identifies people's accounts, so none of it goes in the id. A database holds one organization. */
const KEY = { source: 'unipile', account: 'unipile:organization' };

/** US dollars a month for up to 10 accounts. From https://www.unipile.com/pricing-api/ on 2026-12-21. */
export const MINIMUM_PRICE = '55.00';

/**
 * US dollars a month for each account, by how many there are. The price of the tier reached applies
 * to every account, not only those past the threshold. Same page and date as `MINIMUM_PRICE`.
 */
export const TIERS: { upTo: number; each: string }[] = [
  { upTo: 50, each: '5.50' },
  { upTo: 200, each: '5.00' },
  { upTo: 1000, each: '4.50' },
  { upTo: 5000, each: '4.00' },
  { upTo: Infinity, each: '3.50' },
];

export function monthlyPrice(accounts: number): string {
  if (accounts <= 10) return MINIMUM_PRICE;
  return multiplyDecimals(String(accounts), TIERS.find((t) => accounts <= t.upTo)!.each);
}

export interface UnipileCredentials {
  token: string;
  /** Where accounts are listed: `UNIPILE_API_URL`, given with or without `/v2`, plus `/v2/accounts/`. */
  accountsUrl: string;
}

export function credentialsFrom(env: NodeJS.ProcessEnv): UnipileCredentials {
  const token = requiredEnv(env, 'UNIPILE_API_KEY');
  const address = requiredEnv(env, 'UNIPILE_API_URL');
  const url = URL.canParse(address) ? new URL(address) : null;
  if (url?.protocol !== 'https:') throw new Error('UNIPILE_API_URL must be an https address, such as https://api.unipile.com.');
  return { token, accountsUrl: `${url.origin}${url.pathname.replace(/\/+$/, '').replace(/\/v2$/, '')}/v2/accounts/` };
}

/** Counts connected accounts over every page. Only their number leaves this function. */
async function countAccounts(fetchFn: typeof fetch, credentials: UnipileCredentials): Promise<number> {
  const ids = new Set<string>();
  let offset = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    // The source's only request. The key can act on the accounts; this lists them.
    const body = (await requestJson(fetchFn, 'Unipile', {
      url: offset ? `${credentials.accountsUrl}?offset=${offset}` : credentials.accountsUrl, headers: { 'X-API-KEY': credentials.token },
    })) as { data?: { id?: unknown }[]; has_more?: unknown } | null;
    if (!Array.isArray(body?.data) || typeof body.has_more !== 'boolean') throw unexpectedAnswer('Unipile', 'has no list of accounts');
    for (const account of body.data) {
      if (typeof account?.id !== 'string') throw unexpectedAnswer('Unipile', 'has an account without an id');
      ids.add(account.id);
    }
    if (!body.has_more) return ids.size;
    if (!body.data.length) throw unexpectedAnswer('Unipile', 'has an empty page before the last');
    offset += body.data.length;
  }
  throw unexpectedAnswer('Unipile', `runs past ${MAX_PAGES} pages`);
}

const unipile: DataSource<UnipileCredentials, Record<string, never>, ServiceAccount> = {
  manifest: manifest as DataSourceManifest,

  async sync({ db, credentials, fetch: fetchFn = fetch, now = () => new Date() }) {
    applyServiceCostSchema(db);
    const at = now();
    const month = utcMonth(at);
    const count = await countAccounts(fetchFn, credentials);

    db.transaction(() => {
      closeMonthsBefore(db, KEY, month);
      recordPeakCount(db, KEY, { day: utcDay(at), name: 'accounts', value: count }, at);
      const peak = peakCount(db, KEY, 'accounts', month) ?? count;
      replaceMonthCosts(db, {
        ...KEY, month, partial: false, through: lastFullDay(month, at),
        parts: [{ part: 'accounts', currency: 'USD', amount: monthlyPrice(peak), moneySource: 'estimated' }],
      }, at);
    })();
    return { accounts: [serviceAccount(db, KEY, 'Unipile', month)], gaps: [] };
  },
};

export default unipile;
