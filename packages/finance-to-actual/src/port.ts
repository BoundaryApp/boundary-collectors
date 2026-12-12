/**
 * The part of Actual's Node API this package uses. `actualApi.ts` implements it over
 * `@actual-app/api`; `testing/fakeActual.ts` implements it in memory. Amounts are integer minor
 * units, as in Actual.
 */

export interface ActualAccount {
  id: string;
  name: string;
  offbudget: boolean;
  closed: boolean;
}

export interface ActualTxn {
  id: string;
  accountId: string;
  date: string;
  amount: number;
  importedId: string | null;
  startingBalance: boolean;
  deleted: boolean;
  parentId: string | null;
  isParent: boolean;
}

export interface NewActualTxn {
  date: string;
  amount: number;
  payeeName: string | null;
  importedPayee: string | null;
  notes: string | null;
  categoryId: string | null;
  cleared: boolean;
  importedId: string;
  subtransactions?: { amount: number; categoryId: string | null; notes: string | null }[];
}

export interface ActualCategoryGroup {
  id: string;
  name: string;
  isIncome: boolean;
  categories: { id: string; name: string }[];
}

export interface NewActualSchedule {
  name: string;
  accountId: string;
  payeeName: string;
  amount: number;
  frequency: 'daily' | 'weekly' | 'monthly' | 'yearly';
  interval: number;
  start: string;
  endDate: string | null;
}

export interface ActualPort {
  /** The budget's sync id. */
  budgetId: string;
  accounts(): Promise<ActualAccount[]>;
  /** Every transaction in the account, deleted ones and split children included. */
  transactions(accountId: string): Promise<ActualTxn[]>;
  categoryGroups(): Promise<ActualCategoryGroup[]>;
  createCategoryGroup(name: string): Promise<string>;
  createCategory(name: string, groupId: string, isIncome: boolean): Promise<string>;
  createAccount(a: { name: string; offbudget: boolean }): Promise<string>;
  closeAccount(id: string): Promise<void>;
  addTransactions(accountId: string, txns: NewActualTxn[]): Promise<void>;
  updateTransaction(id: string, fields: { amount?: number; date?: string }): Promise<void>;
  deleteTransaction(id: string): Promise<void>;
  tags(): Promise<string[]>;
  createTag(name: string): Promise<void>;
  schedules(): Promise<{ id: string; name: string }[]>;
  createSchedule(s: NewActualSchedule): Promise<string>;
  balance(accountId: string): Promise<number>;
  close(): Promise<void>;
}
