import type Database from 'better-sqlite3';

/** Timestamps the tables keep for every row; set by the upsert helpers, present on rows read back. */
export interface RowTimes {
  firstSeenAt?: string;
  updatedAt?: string;
}

export interface FinAccount extends RowTimes {
  source: string;
  sourceId: string;
  /** The `accounts.id` of the sync that wrote the row. */
  account: string;
  name: string;
  institution: string | null;
  kind: 'asset' | 'liability';
  subtype: string | null;
  currency: string;
  mask: string | null;
  openedOn: string | null;
  closedOn: string | null;
  excludedFromTotals: boolean;
  extra: Record<string, unknown>;
}

export interface FinCategory extends RowTimes {
  source: string;
  sourceId: string;
  name: string;
  groupName: string | null;
  isIncome: boolean;
  archived: boolean;
  extra: Record<string, unknown>;
}

export interface FinTransaction extends RowTimes {
  source: string;
  sourceId: string;
  accountSourceId: string;
  date: string;
  /** Minor units; negative is money leaving the account. */
  amount: number;
  currency: string;
  baseAmount: number | null;
  baseCurrency: string | null;
  payee: string;
  originalPayee: string | null;
  notes: string | null;
  categorySourceId: string | null;
  status: 'cleared' | 'uncleared' | 'pending';
  parentSourceId: string | null;
  groupSourceId: string | null;
  tags: string[];
  extra: Record<string, unknown>;
  removedAt?: string | null;
}

export interface FinRecurring extends RowTimes {
  source: string;
  sourceId: string;
  accountSourceId: string | null;
  payee: string;
  amount: number;
  currency: string;
  categorySourceId: string | null;
  frequency: 'daily' | 'weekly' | 'monthly' | 'yearly';
  interval: number;
  startDate: string;
  endDate: string | null;
  extra: Record<string, unknown>;
  removedAt?: string | null;
}

export interface FinBalance {
  source: string;
  accountSourceId: string;
  /** The sync's ISO timestamp. */
  asOf: string;
  balance: number;
  currency: string;
}

type Codec = 'text' | 'int' | 'bool' | 'json';
interface TableDef {
  name: string;
  /** [column, field, codec] for every column the upsert writes, keys first. */
  columns: [string, string, Codec][];
  removable: boolean;
  order: string;
}

const KEYS: [string, string, Codec][] = [['source', 'source', 'text'], ['source_id', 'sourceId', 'text']];

const ACCOUNTS: TableDef = {
  name: 'fin_accounts', removable: false, order: 'source, source_id',
  columns: [...KEYS, ['account', 'account', 'text'], ['name', 'name', 'text'], ['institution', 'institution', 'text'],
    ['kind', 'kind', 'text'], ['subtype', 'subtype', 'text'], ['currency', 'currency', 'text'], ['mask', 'mask', 'text'],
    ['opened_on', 'openedOn', 'text'], ['closed_on', 'closedOn', 'text'],
    ['excluded_from_totals', 'excludedFromTotals', 'bool'], ['extra', 'extra', 'json']],
};
const CATEGORIES: TableDef = {
  name: 'fin_categories', removable: false, order: 'source, source_id',
  columns: [...KEYS, ['name', 'name', 'text'], ['group_name', 'groupName', 'text'], ['is_income', 'isIncome', 'bool'],
    ['archived', 'archived', 'bool'], ['extra', 'extra', 'json']],
};
const TRANSACTIONS: TableDef = {
  name: 'fin_transactions', removable: true, order: 'date, source, source_id',
  columns: [...KEYS, ['account_source_id', 'accountSourceId', 'text'], ['date', 'date', 'text'], ['amount', 'amount', 'int'],
    ['currency', 'currency', 'text'], ['base_amount', 'baseAmount', 'int'], ['base_currency', 'baseCurrency', 'text'],
    ['payee', 'payee', 'text'], ['original_payee', 'originalPayee', 'text'], ['notes', 'notes', 'text'],
    ['category_source_id', 'categorySourceId', 'text'], ['status', 'status', 'text'],
    ['parent_source_id', 'parentSourceId', 'text'], ['group_source_id', 'groupSourceId', 'text'],
    ['tags', 'tags', 'json'], ['extra', 'extra', 'json']],
};
const RECURRING: TableDef = {
  name: 'fin_recurring', removable: true, order: 'source, source_id',
  columns: [...KEYS, ['account_source_id', 'accountSourceId', 'text'], ['payee', 'payee', 'text'], ['amount', 'amount', 'int'],
    ['currency', 'currency', 'text'], ['category_source_id', 'categorySourceId', 'text'], ['frequency', 'frequency', 'text'],
    ['interval', 'interval', 'int'], ['start_date', 'startDate', 'text'], ['end_date', 'endDate', 'text'], ['extra', 'extra', 'json']],
};

function encode(value: unknown, codec: Codec): unknown {
  if (value === undefined || value === null) return null;
  if (codec === 'bool') return value ? 1 : 0;
  if (codec === 'json') return JSON.stringify(value);
  if (codec === 'int' && !Number.isSafeInteger(value)) throw new Error(`Not an integer: ${String(value)}`);
  return value;
}

function decode(value: unknown, codec: Codec): unknown {
  if (value === null) return null;
  if (codec === 'bool') return value === 1;
  if (codec === 'json') return JSON.parse(value as string);
  return value;
}

function upsert(db: Database.Database, def: TableDef, row: object, now: Date): void {
  const r = row as Record<string, unknown>;
  const values = def.columns.map(([, field, codec]) => encode(r[field], codec));
  const cols = def.columns.map(([c]) => c);
  const existing = db.prepare(`SELECT * FROM ${def.name} WHERE source = ? AND source_id = ?`).get(values[0], values[1]) as Record<string, unknown> | undefined;
  const at = now.toISOString();
  if (!existing) {
    db.prepare(`INSERT INTO ${def.name} (${cols.join(', ')}, first_seen_at, updated_at) VALUES (${cols.map(() => '?').join(', ')}, ?, ?)`)
      .run(...values, at, at);
    return;
  }
  const changed = cols.some((c, i) => existing[c] !== values[i]) || (def.removable && existing.removed_at !== null);
  if (!changed) return;
  const sets = cols.slice(2).map((c) => `${c} = ?`).join(', ');
  db.prepare(`UPDATE ${def.name} SET ${sets}, updated_at = ?${def.removable ? ', removed_at = NULL' : ''} WHERE source = ? AND source_id = ?`)
    .run(...values.slice(2), at, values[0], values[1]);
}

function read<T>(db: Database.Database, def: TableDef, source?: string): T[] {
  const rows = db.prepare(`SELECT * FROM ${def.name} WHERE (? IS NULL OR source = ?) ORDER BY ${def.order}`).all(source ?? null, source ?? null) as Record<string, unknown>[];
  return rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const [c, field, codec] of def.columns) out[field] = decode(row[c], codec);
    out.firstSeenAt = row.first_seen_at;
    out.updatedAt = row.updated_at;
    if (def.removable) out.removedAt = row.removed_at;
    return out as T;
  });
}

/**
 * Inserts a row, or updates every column but `first_seen_at`. `updated_at` moves only when a
 * column changed; an upsert of a removed row clears `removed_at`.
 */
export const upsertFinAccount = (db: Database.Database, row: FinAccount, now: Date) => upsert(db, ACCOUNTS, row, now);
export const upsertFinCategory = (db: Database.Database, row: FinCategory, now: Date) => upsert(db, CATEGORIES, row, now);
export const upsertFinTransaction = (db: Database.Database, row: FinTransaction, now: Date) => upsert(db, TRANSACTIONS, row, now);
export const upsertFinRecurring = (db: Database.Database, row: FinRecurring, now: Date) => upsert(db, RECURRING, row, now);

export const readFinAccounts = (db: Database.Database, opts: { source?: string } = {}) => read<FinAccount>(db, ACCOUNTS, opts.source);
export const readFinCategories = (db: Database.Database, opts: { source?: string } = {}) => read<FinCategory>(db, CATEGORIES, opts.source);
/** Every transaction, removed ones included, ordered by date, source and source id. */
export const readFinTransactions = (db: Database.Database, opts: { source?: string } = {}) => read<FinTransaction>(db, TRANSACTIONS, opts.source);
export const readFinRecurring = (db: Database.Database, opts: { source?: string } = {}) => read<FinRecurring>(db, RECURRING, opts.source);

/**
 * Sets `removed_at` on the source's rows in scope whose source id is not in `keep` and that are not
 * removed already. Call it only for a window the source fetched completely. Returns the count.
 */
export function markRemoved(
  db: Database.Database,
  args: { source: string; table: 'fin_transactions' | 'fin_recurring'; keep: string[]; scope?: { accountSourceId?: string; dateFrom?: string; dateTo?: string } },
  now: Date
): number {
  const { scope = {} } = args;
  if (args.table === 'fin_recurring' && (scope.dateFrom || scope.dateTo)) throw new Error('fin_recurring has no date to scope by');
  const dateClause = args.table === 'fin_transactions' ? ' AND (@dateFrom IS NULL OR date >= @dateFrom) AND (@dateTo IS NULL OR date <= @dateTo)' : '';
  return db.prepare(
    `UPDATE ${args.table} SET removed_at = @now
     WHERE source = @source AND removed_at IS NULL
       AND (@account IS NULL OR account_source_id = @account)${dateClause}
       AND source_id NOT IN (SELECT value FROM json_each(@keep))`
  ).run({
    now: now.toISOString(), source: args.source, account: scope.accountSourceId ?? null,
    ...(args.table === 'fin_transactions' ? { dateFrom: scope.dateFrom ?? null, dateTo: scope.dateTo ?? null } : {}),
    keep: JSON.stringify(args.keep),
  }).changes;
}

/** Records an account's balance as of one sync; the same (source, account, as_of) twice keeps the first. */
export function insertFinBalance(db: Database.Database, row: FinBalance): void {
  db.prepare(
    `INSERT INTO fin_balances (source, account_source_id, as_of, balance, currency) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT DO NOTHING`
  ).run(row.source, row.accountSourceId, row.asOf, encode(row.balance, 'int'), row.currency);
}

/** The latest balance of every account, ordered by source and account. */
export function latestBalances(db: Database.Database): FinBalance[] {
  return db.prepare(
    `SELECT source, account_source_id AS accountSourceId, as_of AS asOf, balance, currency FROM fin_balances b
     WHERE as_of = (SELECT max(as_of) FROM fin_balances WHERE source = b.source AND account_source_id = b.account_source_id)
     ORDER BY source, account_source_id`
  ).all() as FinBalance[];
}
