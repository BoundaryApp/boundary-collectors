import type { ActualAccount, ActualCategoryGroup, ActualPort, ActualTxn, NewActualSchedule, NewActualTxn } from '../port.ts';

/** A transaction as the fake stores it: what the port returns, plus what was written. */
export interface FakeTxn extends ActualTxn {
  payeeName: string | null;
  importedPayee: string | null;
  notes: string | null;
  categoryId: string | null;
  cleared: boolean;
}

export interface FakeState {
  budgetId: string;
  accounts: ActualAccount[];
  txns: FakeTxn[];
  groups: ActualCategoryGroup[];
  tags: string[];
  schedules: (NewActualSchedule & { id: string })[];
  /** Every mutating call, as `<method> <first argument> [<count>]`. */
  calls: string[];
  failAddFor: string[];
  /** Category id to the is_income it was created with. */
  categoryKinds: Map<string, boolean>;
}

export interface FakeInit {
  budgetId?: string;
  accounts?: ActualAccount[];
  txns?: (Partial<FakeTxn> & { accountId: string; date: string; amount: number })[];
  groups?: ActualCategoryGroup[];
  tags?: string[];
  schedules?: (NewActualSchedule & { id: string })[];
  /** Accounts whose `addTransactions` throws. */
  failAddFor?: string[];
}

const DEFAULT_GROUPS: ActualCategoryGroup[] = [{ id: 'group-income', name: 'Income', isIncome: true, categories: [{ id: 'cat-income', name: 'Income' }] }];

/** An in-memory `ActualPort` for tests. */
export function fakeActual(init: FakeInit = {}): ActualPort & { state: FakeState } {
  let seq = 0;
  const id = (prefix: string) => `${prefix}-${++seq}`;
  const blank = (accountId: string): FakeTxn => ({
    id: id('txn'), accountId, date: '', amount: 0, importedId: null, startingBalance: false, deleted: false, parentId: null, isParent: false,
    payeeName: null, importedPayee: null, notes: null, categoryId: null, cleared: false,
  });
  const state: FakeState = {
    budgetId: init.budgetId ?? 'budget-1',
    accounts: structuredClone(init.accounts ?? []),
    txns: (init.txns ?? []).map((t) => ({ ...blank(t.accountId), ...t })),
    groups: structuredClone(init.groups ?? DEFAULT_GROUPS),
    tags: [...(init.tags ?? [])],
    schedules: structuredClone(init.schedules ?? []),
    calls: [],
    failAddFor: init.failAddFor ?? [],
    categoryKinds: new Map(),
  };
  const txn = (txnId: string) => {
    const t = state.txns.find((x) => x.id === txnId);
    if (!t) throw new Error(`No transaction ${txnId}`);
    return t;
  };
  const view = (t: FakeTxn): ActualTxn => ({
    id: t.id, accountId: t.accountId, date: t.date, amount: t.amount, importedId: t.importedId, startingBalance: t.startingBalance,
    deleted: t.deleted, parentId: t.parentId, isParent: t.isParent,
  });

  return {
    state,
    get budgetId() { return state.budgetId; },
    async accounts() { return structuredClone(state.accounts); },
    async transactions(accountId) { return state.txns.filter((t) => t.accountId === accountId).map(view); },
    async categoryGroups() { return structuredClone(state.groups); },
    async createCategoryGroup(name) {
      state.calls.push(`createCategoryGroup ${name}`);
      // Actual refuses a group whose name matches any other, ignoring case.
      if (state.groups.some((g) => g.name.toLowerCase() === name.toLowerCase())) throw new Error('category group already exists');
      const groupId = id('group');
      state.groups.push({ id: groupId, name, isIncome: false, categories: [] });
      return groupId;
    },
    async createCategory(name, groupId, isIncome) {
      state.calls.push(`createCategory ${name}`);
      const group = state.groups.find((g) => g.id === groupId);
      if (!group) throw new Error(`No group ${groupId}`);
      const catId = id('cat');
      state.categoryKinds.set(catId, isIncome);
      group.categories.push({ id: catId, name });
      return catId;
    },
    async createAccount(a) {
      state.calls.push(`createAccount ${a.name}`);
      const accountId = id('acct');
      state.accounts.push({ id: accountId, name: a.name, offbudget: a.offbudget, closed: false });
      return accountId;
    },
    async closeAccount(accountId) {
      state.calls.push(`closeAccount ${accountId}`);
      state.accounts.find((a) => a.id === accountId)!.closed = true;
    },
    async addTransactions(accountId, txns: NewActualTxn[]) {
      state.calls.push(`addTransactions ${accountId} ${txns.length}`);
      if (state.failAddFor.includes(accountId)) throw new Error(`fake failure for ${accountId}`);
      for (const t of txns) {
        const parent: FakeTxn = {
          ...blank(accountId), date: t.date, amount: t.amount, importedId: t.importedId, payeeName: t.payeeName, importedPayee: t.importedPayee,
          notes: t.notes, categoryId: t.subtransactions?.length ? null : t.categoryId, cleared: t.cleared, isParent: !!t.subtransactions?.length,
        };
        state.txns.push(parent);
        for (const s of t.subtransactions ?? []) {
          state.txns.push({ ...blank(accountId), date: t.date, amount: s.amount, categoryId: s.categoryId, notes: s.notes, parentId: parent.id, cleared: t.cleared, payeeName: t.payeeName });
        }
      }
    },
    async updateTransaction(txnId, fields) {
      state.calls.push(`updateTransaction ${txnId}`);
      Object.assign(txn(txnId), fields);
    },
    async deleteTransaction(txnId) {
      state.calls.push(`deleteTransaction ${txnId}`);
      txn(txnId).deleted = true;
      for (const child of state.txns.filter((t) => t.parentId === txnId)) child.deleted = true;
    },
    async tags() { return [...state.tags]; },
    async createTag(name) {
      state.calls.push(`createTag ${name}`);
      state.tags.push(name);
    },
    async schedules() { return state.schedules.map((s) => ({ id: s.id, name: s.name })); },
    async createSchedule(s) {
      state.calls.push(`createSchedule ${s.name}`);
      const scheduleId = id('sched');
      state.schedules.push({ ...s, id: scheduleId });
      return scheduleId;
    },
    async balance(accountId) {
      return state.txns.filter((t) => t.accountId === accountId && !t.deleted && t.parentId === null).reduce((sum, t) => sum + t.amount, 0);
    },
    async close() {},
  };
}
