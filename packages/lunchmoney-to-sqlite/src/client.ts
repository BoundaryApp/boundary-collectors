import { fetchJson } from '@boundarylabs/sqlite-source';
import type { LmAsset, LmCategory, LmPlaidAccount, LmRecurringItem, LmTag, LmTransaction, LmUser } from './lmTypes.ts';
import { monthRange } from './months.ts';

export const PROVIDER = 'Lunch Money';
const BASE = 'https://dev.lunchmoney.app';
export const PAGE_SIZE = 1000;

/** The path and query of one page of a month's transactions, debits negative, pending included. */
export function transactionsPath(month: string, page: number): string {
  const { start, end } = monthRange(month);
  const q = new URLSearchParams({
    start_date: start, end_date: end, debit_as_negative: 'true', pending: 'true', limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE),
  });
  return `/v1/transactions?${q}`;
}

/** Lunch Money's v1 REST API. Errors are `ProviderError`s, whose messages never contain the token. */
export class LmClient {
  private readonly fetchFn: typeof fetch;
  private readonly token: string;

  constructor(token: string, fetchFn: typeof fetch = fetch) {
    this.token = token;
    this.fetchFn = fetchFn;
  }

  private get<T>(path: string): Promise<T> {
    return fetchJson<T>(this.fetchFn, PROVIDER, `${BASE}${path}`, this.token);
  }

  me = () => this.get<LmUser>('/v1/me');
  assets = async () => (await this.get<{ assets: LmAsset[] }>('/v1/assets')).assets;
  plaidAccounts = async () => (await this.get<{ plaid_accounts: LmPlaidAccount[] }>('/v1/plaid_accounts')).plaid_accounts;
  categories = async () => (await this.get<{ categories: LmCategory[] }>('/v1/categories')).categories;
  tags = () => this.get<LmTag[]>('/v1/tags');
  recurringItems = () => this.get<LmRecurringItem[]>('/v1/recurring_items?debit_as_negative=true');
  transaction = (id: number) => this.get<LmTransaction>(`/v1/transactions/${id}?debit_as_negative=true`);

  /** Every transaction dated in a `YYYY-MM` month, paging until LM says there is no more. */
  async transactions(month: string): Promise<LmTransaction[]> {
    const all: LmTransaction[] = [];
    for (let page = 0; ; page++) {
      const body = await this.get<{ transactions: LmTransaction[]; has_more?: boolean }>(transactionsPath(month, page));
      all.push(...body.transactions);
      if (!body.has_more || body.transactions.length === 0) return all;
    }
  }
}
