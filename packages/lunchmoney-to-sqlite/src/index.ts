import {
  applyFinanceSchema, insertFinBalance, markRemoved, upsertFinAccount, upsertFinCategory, upsertFinRecurring, upsertFinTransaction, writeRawVersions,
} from '@boundarylabs/finance-tables';
import { ProviderError, readCursor, writeCursor } from '@boundarylabs/sqlite-source';
import type { DataSource, DataSourceManifest, Gap } from '@boundarylabs/sqlite-source';
import manifest from '../datasource.json' with { type: 'json' };
import { LmClient } from './client.ts';
import type { LmTransaction } from './lmTypes.ts';
import { accountId, SOURCE, toFinAccounts, toFinBalances, toFinCategories, toFinRecurring, toFinTransaction } from './mapping.ts';
import { monthRange, monthsToFetch } from './months.ts';

export interface LunchMoneyCredentials {
  token: string;
}

export interface LunchMoneyOptions {
  /** The earliest `YYYY-MM` month to fetch. */
  since: string;
  /** Refetch every month from `since`, not only the recent window. */
  full: boolean;
}

export const RAW_TABLE = 'lunchmoney_raw';

const raw = (kind: string, items: { id: number }[]) => items.map((body) => ({ kind, remoteId: String(body.id), body }));

/**
 * The rows LM returns for a month, with what the list leaves out: split parents (fetched by id)
 * and transaction-group members (taken from the group's children). The group itself is kept only
 * as a raw object; as a row it would count its members twice.
 */
async function expandMonth(client: LmClient, listed: LmTransaction[]): Promise<{ rows: LmTransaction[]; raws: LmTransaction[] }> {
  const byId = new Map<number, LmTransaction>();
  const raws: LmTransaction[] = [...listed];
  for (const t of listed) {
    if (t.is_group) {
      for (const child of t.children ?? []) {
        if (child.id != null && !byId.has(child.id)) byId.set(child.id, { ...child, group_id: t.id } as LmTransaction);
      }
    } else {
      byId.set(t.id, t);
    }
  }
  const missingParents = new Set<number>();
  for (const t of byId.values()) if (t.parent_id != null && !byId.has(t.parent_id)) missingParents.add(t.parent_id);
  for (const id of missingParents) {
    const parent = await client.transaction(id);
    raws.push(parent);
    byId.set(id, parent);
  }
  return { rows: [...byId.values()], raws };
}

const lunchmoney: DataSource<LunchMoneyCredentials, LunchMoneyOptions> = {
  manifest: manifest as DataSourceManifest,

  async sync({ db, credentials, options, log, fetch: fetchFn, now = () => new Date() }) {
    const at = now();
    const client = new LmClient(credentials.token, fetchFn ?? fetch);
    applyFinanceSchema(db);

    const user = await client.me();
    const account = accountId(user);
    const [assets, plaid, categories, tags, recurring] = await Promise.all([
      client.assets(), client.plaidAccounts(), client.categories(), client.tags(), client.recurringItems(),
    ]);
    db.transaction(() => {
      writeRawVersions(db, RAW_TABLE, account, [
        { kind: 'me', remoteId: String(user.user_id), body: user },
        ...raw('asset', assets), ...raw('plaid_account', plaid), ...raw('category', categories), ...raw('tag', tags), ...raw('recurring_item', recurring),
      ], at);
      for (const a of toFinAccounts(assets, plaid, user)) upsertFinAccount(db, a, at);
      for (const c of toFinCategories(categories)) upsertFinCategory(db, c, at);
      const items = recurring.map(toFinRecurring).filter((r) => r !== null);
      for (const r of items) upsertFinRecurring(db, r, at);
      markRemoved(db, { source: SOURCE, table: 'fin_recurring', keep: recurring.map((r) => String(r.id)) }, at);
      for (const b of toFinBalances(assets, plaid, at.toISOString())) insertFinBalance(db, b);
    })();

    const cursorKey = { source: SOURCE, account, key: 'transactions' };
    const months = monthsToFetch({ since: options.since, today: at.toISOString().slice(0, 10), cursor: readCursor(db, cursorKey), full: options.full });
    const gaps: Gap[] = [];
    // Group members can be dated outside their group's month, so ids seen anywhere in this run are kept.
    const seen = new Set<string>();
    for (const month of months) {
      try {
        const { rows, raws } = await expandMonth(client, await client.transactions(month));
        const mapped = rows.map((t) => toFinTransaction(t, user));
        for (const t of mapped) seen.add(t.sourceId);
        const { start, end } = monthRange(month);
        db.transaction(() => {
          writeRawVersions(db, RAW_TABLE, account, raw('transaction', raws), at);
          for (const t of mapped) upsertFinTransaction(db, t, at);
          markRemoved(db, { source: SOURCE, table: 'fin_transactions', keep: [...seen], scope: { dateFrom: start, dateTo: end } }, at);
          if (gaps.length === 0) writeCursor(db, { ...cursorKey, value: month }, at);
        })();
        log(`Lunch Money ${month}: ${mapped.length} transactions`);
      } catch (error) {
        const reason = error instanceof ProviderError ? error.message : `${(error as Error).name}: ${(error as Error).message}`;
        gaps.push({ message: `Lunch Money transactions for ${month} failed: ${reason}`, fix: 'The next sync retries this month.' });
      }
    }
    return { accounts: [{ account, displayName: user.user_name }], gaps };
  },
};

export default lunchmoney;
