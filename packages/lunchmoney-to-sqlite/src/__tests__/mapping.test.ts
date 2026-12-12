import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LmAsset, LmCategory, LmPlaidAccount, LmRecurringItem, LmTransaction, LmUser } from '../lmTypes.ts';
import { toFinAccounts, toFinBalances, toFinCategories, toFinRecurring, toFinTransaction } from '../mapping.ts';

const data = <T>(name: string): T => JSON.parse(readFileSync(join(import.meta.dirname, '../../synthetic-data', name), 'utf8')) as T;
const user = data<LmUser>('me.json');
const assets = data<{ assets: LmAsset[] }>('assets.json').assets;
const plaid = data<{ plaid_accounts: LmPlaidAccount[] }>('plaid_accounts.json').plaid_accounts;
const jan = data<{ transactions: LmTransaction[] }>('transactions-2025-01.json').transactions;
const byId = (id: number) => toFinTransaction(jan.find((t) => t.id === id)!, user);

describe('toFinAccounts', () => {
  const accounts = toFinAccounts(assets, plaid, user);

  it('maps assets and Plaid accounts into one id space, plus the no-account account', () => {
    expect(accounts.map((a) => a.sourceId)).toEqual(['asset:101', 'asset:102', 'plaid:201', 'plaid:202', 'none']);
    expect(accounts.every((a) => a.source === 'lunchmoney' && a.account === 'lunchmoney:9001')).toBe(true);
    expect(accounts.at(-1)).toMatchObject({ name: 'No account', currency: 'USD', kind: 'asset' });
  });

  it('marks credit assets and Plaid credit accounts as liabilities', () => {
    const kind = (id: string) => accounts.find((a) => a.sourceId === id)!.kind;
    expect([kind('asset:101'), kind('asset:102'), kind('plaid:201'), kind('plaid:202')]).toEqual(['asset', 'liability', 'asset', 'liability']);
  });

  it('marks an inactive Plaid account closed', () => {
    expect(accounts.find((a) => a.sourceId === 'plaid:202')!.closedOn).toBe('2024-09-30');
    expect(accounts.find((a) => a.sourceId === 'plaid:201')).toMatchObject({ closedOn: null, mask: '1234', institution: 'Example Credit Union' });
  });
});

describe('toFinBalances', () => {
  it('negates liability balances', () => {
    const balances = toFinBalances(assets, plaid, '2025-02-15T00:00:00.000Z');
    expect(balances.find((b) => b.accountSourceId === 'asset:102')!.balance).toBe(-50000);
    expect(balances.find((b) => b.accountSourceId === 'plaid:201')!.balance).toBe(240012);
  });
});

describe('toFinCategories', () => {
  it('flattens groups and names each child group', () => {
    const cats = toFinCategories(data<{ categories: LmCategory[] }>('categories.json').categories);
    expect(cats.map((c) => [c.sourceId, c.name, c.groupName, c.isIncome])).toEqual([
      ['302', 'Groceries', 'Food', false], ['303', 'Coffee Shops', 'Food', false], ['304', 'Salary', null, true],
    ]);
  });
});

describe('toFinTransaction', () => {
  it('points split children at their parent', () => {
    expect(byId(1003)).toMatchObject({ parentSourceId: '1002', amount: -6000, accountSourceId: 'plaid:201', categorySourceId: '302' });
  });

  it('keeps base amounts for a foreign-currency row only', () => {
    expect(byId(1022)).toMatchObject({ currency: 'EUR', amount: -2000, baseCurrency: 'USD', baseAmount: -2173 });
    expect(byId(1001)).toMatchObject({ currency: 'USD', baseAmount: null, baseCurrency: null });
  });

  it('puts a row with no account under none', () => {
    expect(byId(1023).accountSourceId).toBe('none');
  });

  it('keeps unmapped fields in extra and maps status, tags and payees', () => {
    const t = byId(1001);
    expect(t.extra.plaid_metadata).toEqual({ merchant_name: 'Example Grocer', pending_transaction_id: null });
    expect(t.extra).not.toHaveProperty('amount');
    expect(t).toMatchObject({ payee: 'Example Grocer', originalPayee: 'EXAMPLE GROCER #12', status: 'cleared', date: '2025-01-03' });
    expect(byId(1020).status).toBe('pending');
    expect(byId(1024).tags).toEqual(['coffee']);
  });
});

describe('toFinRecurring', () => {
  const items = data<LmRecurringItem[]>('recurring_items.json');
  it('maps granularity and quantity', () => {
    expect(toFinRecurring(items[0])).toMatchObject({ sourceId: '501', accountSourceId: 'plaid:201', frequency: 'monthly', interval: 1, amount: -1299, startDate: '2023-01-15', endDate: null });
    expect(toFinRecurring(items[1])).toMatchObject({ accountSourceId: 'asset:102', endDate: '2024-12-31' });
  });
  it('returns null for a granularity it cannot express', () => {
    expect(toFinRecurring({ ...items[0], granularity: 'quarter' })).toBeNull();
  });
});
