import { minorDigits, toMinorUnits } from '@boundarylabs/finance-tables';
import type { FinAccount, FinBalance, FinCategory, FinRecurring, FinTransaction } from '@boundarylabs/finance-tables';
import type { LmAsset, LmCategory, LmPlaidAccount, LmRecurringItem, LmTransaction, LmUser } from './lmTypes.ts';

export const SOURCE = 'lunchmoney';
/** The synthetic account for transactions LM has on no account. */
export const NO_ACCOUNT = 'none';

const LIABILITY_ASSET_TYPES = new Set(['credit', 'loan', 'other liability']);
const LIABILITY_PLAID_TYPES = new Set(['credit', 'loan']);
const CLOSED_PLAID_STATUSES = new Set(['inactive', 'closed']);

export const accountId = (user: LmUser) => `${SOURCE}:${user.user_id}`;
const currency = (c: string) => c.toUpperCase();
const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : null);
const isAssetLiability = (a: LmAsset) => LIABILITY_ASSET_TYPES.has(a.type_name.toLowerCase());
const isPlaidLiability = (p: LmPlaidAccount) => LIABILITY_PLAID_TYPES.has(p.type.toLowerCase());

/** `asset:<id>`, `plaid:<id>` or `none`: LM's two kinds of account in one id space. */
export function accountSourceId(r: { asset_id?: number | null; plaid_account_id?: number | null }): string {
  if (r.asset_id != null) return `asset:${r.asset_id}`;
  if (r.plaid_account_id != null) return `plaid:${r.plaid_account_id}`;
  return NO_ACCOUNT;
}

function omit(o: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
}

/** LM gives `to_base` as a JSON number; it is formatted to the currency's digits before conversion. */
function numberToMinor(n: number, cur: string): number {
  return toMinorUnits(n.toFixed(minorDigits(cur)), cur);
}

export function toFinAccounts(assets: LmAsset[], plaid: LmPlaidAccount[], user: LmUser): FinAccount[] {
  const account = accountId(user);
  return [
    ...assets.map((a): FinAccount => ({
      source: SOURCE, sourceId: `asset:${a.id}`, account, name: a.display_name || a.name, institution: a.institution_name,
      kind: isAssetLiability(a) ? 'liability' : 'asset', subtype: a.subtype_name ?? a.type_name, currency: currency(a.currency),
      mask: null, openedOn: day(a.created_at), closedOn: day(a.closed_on), excludedFromTotals: !!a.exclude_transactions,
      extra: omit(a, ['id', 'display_name', 'institution_name', 'subtype_name', 'currency', 'created_at', 'closed_on', 'exclude_transactions', 'balance', 'balance_as_of']),
    })),
    ...plaid.map((p): FinAccount => ({
      source: SOURCE, sourceId: `plaid:${p.id}`, account, name: p.display_name || p.name, institution: p.institution_name,
      kind: isPlaidLiability(p) ? 'liability' : 'asset', subtype: p.subtype ?? p.type, currency: currency(p.currency),
      mask: p.mask, openedOn: day(p.date_linked),
      closedOn: CLOSED_PLAID_STATUSES.has(p.status) ? day(p.balance_last_update) : null, excludedFromTotals: false,
      extra: omit(p, ['id', 'display_name', 'institution_name', 'subtype', 'currency', 'mask', 'date_linked', 'balance', 'balance_last_update', 'to_base']),
    })),
    {
      source: SOURCE, sourceId: NO_ACCOUNT, account, name: 'No account', institution: null, kind: 'asset', subtype: null,
      currency: currency(user.primary_currency), mask: null, openedOn: null, closedOn: null, excludedFromTotals: false, extra: {},
    },
  ];
}

/** Balances as of one sync, negated for liabilities so an amount owed is negative. */
export function toFinBalances(assets: LmAsset[], plaid: LmPlaidAccount[], asOf: string): FinBalance[] {
  const balance = (amount: string, cur: string, liability: boolean) => {
    const minor = toMinorUnits(amount, cur);
    return liability && minor !== 0 ? -minor : minor;
  };
  return [
    ...assets.map((a) => ({ source: SOURCE, accountSourceId: `asset:${a.id}`, asOf, balance: balance(a.balance, a.currency, isAssetLiability(a)), currency: currency(a.currency) })),
    ...plaid.map((p) => ({ source: SOURCE, accountSourceId: `plaid:${p.id}`, asOf, balance: balance(p.balance, p.currency, isPlaidLiability(p)), currency: currency(p.currency) })),
  ];
}

/** Categories without the groups themselves; each child carries its group's name. */
export function toFinCategories(categories: LmCategory[]): FinCategory[] {
  const groups = new Map(categories.filter((c) => c.is_group).map((g) => [g.id, g]));
  const children = new Map<number, number>();
  for (const g of groups.values()) for (const c of g.children ?? []) children.set(c.id, g.id);
  return categories.filter((c) => !c.is_group).map((c) => {
    const groupId = c.group_id ?? children.get(c.id) ?? null;
    return {
      source: SOURCE, sourceId: String(c.id), name: c.name, groupName: groupId == null ? null : (groups.get(groupId)?.name ?? null),
      isIncome: !!c.is_income, archived: !!c.archived, extra: omit(c, ['id', 'name', 'is_income', 'archived', 'is_group', 'group_id']),
    };
  });
}

const TRANSACTION_COLUMNS = ['id', 'date', 'amount', 'currency', 'to_base', 'payee', 'original_name', 'notes', 'category_id',
  'status', 'is_pending', 'tags', 'parent_id', 'group_id', 'asset_id', 'plaid_account_id', 'children'];

/**
 * One LM transaction (fetched with `debit_as_negative=true`) as a finance row. `to_base` is kept only
 * when the row is in another currency than the user's primary one, with the sign of `amount`.
 */
export function toFinTransaction(t: LmTransaction, user: LmUser): FinTransaction {
  const cur = currency(t.currency);
  const primary = currency(user.primary_currency);
  const amount = toMinorUnits(t.amount, cur);
  let baseAmount: number | null = null;
  if (cur !== primary && typeof t.to_base === 'number') {
    const base = Math.abs(numberToMinor(t.to_base, primary));
    baseAmount = amount < 0 ? -base : base;
  }
  return {
    source: SOURCE, sourceId: String(t.id), accountSourceId: accountSourceId(t), date: t.date, amount, currency: cur,
    baseAmount, baseCurrency: baseAmount === null ? null : primary,
    payee: t.payee ?? '', originalPayee: t.original_name ?? null, notes: t.notes || null,
    categorySourceId: t.category_id == null ? null : String(t.category_id),
    status: t.is_pending || t.status === 'pending' ? 'pending' : t.status === 'cleared' ? 'cleared' : 'uncleared',
    parentSourceId: t.parent_id == null ? null : String(t.parent_id),
    groupSourceId: t.group_id == null ? null : String(t.group_id),
    tags: (t.tags ?? []).map((tag) => tag.name),
    extra: omit(t, TRANSACTION_COLUMNS),
  };
}

const FREQUENCIES: Record<string, FinRecurring['frequency']> = { day: 'daily', week: 'weekly', month: 'monthly', year: 'yearly' };

/** A recurring item, or null when its granularity has no finance-table frequency or it has no start date. */
export function toFinRecurring(r: LmRecurringItem): FinRecurring | null {
  const frequency = FREQUENCIES[r.granularity];
  const startDate = r.start_date ?? r.billing_date ?? null;
  if (!frequency || !startDate) return null;
  const cur = currency(r.currency);
  return {
    source: SOURCE, sourceId: String(r.id),
    accountSourceId: r.asset_id == null && r.plaid_account_id == null ? null : accountSourceId(r),
    payee: r.payee, amount: toMinorUnits(r.amount, cur), currency: cur,
    categorySourceId: r.category_id == null ? null : String(r.category_id),
    frequency, interval: r.quantity || 1, startDate, endDate: r.end_date,
    extra: omit(r, ['id', 'payee', 'amount', 'currency', 'category_id', 'granularity', 'quantity', 'start_date', 'end_date', 'asset_id', 'plaid_account_id']),
  };
}
