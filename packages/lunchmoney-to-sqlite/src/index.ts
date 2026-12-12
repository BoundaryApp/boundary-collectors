import {
  applyFinanceSchema, insertFinBalance, markRemoved, upsertFinAccount, upsertFinCategory, upsertFinRecurring, upsertFinTransaction, writeRawVersions,
} from '@boundarylabs/finance-tables';
import { ProviderError, readCursor, writeCursor } from '@boundarylabs/sqlite-source';
import type { FinBalance, FinTransaction } from '@boundarylabs/finance-tables';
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
    // Raw objects are written first and on their own, so a row that fails to map loses nothing.
    writeRawVersions(db, RAW_TABLE, account, [
      { kind: 'me', remoteId: String(user.user_id), body: user },
      ...raw('asset', assets), ...raw('plaid_account', plaid), ...raw('category', categories), ...raw('tag', tags), ...raw('recurring_item', recurring),
    ], at);
    const gaps: Gap[] = [];
    db.transaction(() => {
      for (const a of toFinAccounts(assets, plaid, user)) upsertFinAccount(db, a, at);
      for (const c of toFinCategories(categories)) upsertFinCategory(db, c, at);
      const items = recurring.map(toFinRecurring).filter((r) => r !== null);
      for (const r of items) upsertFinRecurring(db, r, at);
      markRemoved(db, { source: SOURCE, table: 'fin_recurring', keep: recurring.map((r) => String(r.id)) }, at);
      const balances: [string, () => FinBalance[]][] = [
        ...assets.map((a): [string, () => FinBalance[]] => [`asset:${a.id}`, () => toFinBalances([a], [], at.toISOString())]),
        ...plaid.map((p): [string, () => FinBalance[]] => [`plaid:${p.id}`, () => toFinBalances([], [p], at.toISOString())]),
      ];
      for (const [id, balance] of balances) {
        try {
          for (const b of balance()) insertFinBalance(db, b);
        } catch (error) {
          gaps.push({ message: `Lunch Money balance of ${id} not stored: ${(error as Error).message}` });
        }
      }
    })();

    const cursorKey = { source: SOURCE, account, key: 'transactions' };
    const months = monthsToFetch({ since: options.since, today: at.toISOString().slice(0, 10), cursor: readCursor(db, cursorKey), full: options.full });
    let fetchFailed = false;
    const fetchedGroups = new Set<string>();
    // Group members can be dated outside their group's month, so ids seen anywhere in this run are kept.
    const seen = new Set<string>();
    for (const month of months) {
      try {
        const listed = await client.transactions(month);
        for (const t of listed) if (t.is_group) fetchedGroups.add(String(t.id));
        const { rows, raws } = await expandMonth(client, listed);
        writeRawVersions(db, RAW_TABLE, account, raw('transaction', raws), at);
        const mapped: FinTransaction[] = [];
        for (const t of rows) {
          seen.add(String(t.id));
          try {
            mapped.push(toFinTransaction(t, user));
          } catch (error) {
            gaps.push({ message: `Lunch Money transaction ${t.id} (${month}) not stored: ${(error as Error).message}` });
          }
        }
        const { start, end } = monthRange(month);
        db.transaction(() => {
          for (const t of mapped) upsertFinTransaction(db, t, at);
          // A member or child whose group or parent was not fetched in this run is left alone.
          const linked = db.prepare(
            `SELECT source_id, group_source_id, parent_source_id FROM fin_transactions WHERE source = ? AND date BETWEEN ? AND ?
               AND (group_source_id IS NOT NULL OR parent_source_id IS NOT NULL)`
          ).all(SOURCE, start, end) as { source_id: string; group_source_id: string | null; parent_source_id: string | null }[];
          const keep = new Set(seen);
          for (const r of linked) {
            if ((r.group_source_id && !fetchedGroups.has(r.group_source_id)) || (r.parent_source_id && !seen.has(r.parent_source_id))) keep.add(r.source_id);
          }
          markRemoved(db, { source: SOURCE, table: 'fin_transactions', keep: [...keep], scope: { dateFrom: start, dateTo: end } }, at);
          if (!fetchFailed) writeCursor(db, { ...cursorKey, value: month }, at);
        })();
        log(`Lunch Money ${month}: ${mapped.length} transactions`);
      } catch (error) {
        const reason = error instanceof ProviderError ? error.message : `${(error as Error).name}: ${(error as Error).message}`;
        fetchFailed = true;
        gaps.push({ message: `Lunch Money transactions for ${month} failed: ${reason}`, fix: 'The next sync retries this month.' });
      }
    }
    return { accounts: [{ account, displayName: user.user_name }], gaps };
  },
};

export default lunchmoney;
