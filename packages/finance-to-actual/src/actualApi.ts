import { existsSync } from 'node:fs';
import type { ActualPort, ActualTxn } from './port.ts';

export interface ActualEnv {
  ACTUAL_SERVER_URL: string;
  ACTUAL_PASSWORD: string;
  ACTUAL_BUDGET_ID: string;
  ACTUAL_DATA_DIR: string;
  ACTUAL_ENCRYPTION_PASSWORD?: string;
}

const REQUIRED = ['ACTUAL_SERVER_URL', 'ACTUAL_PASSWORD', 'ACTUAL_BUDGET_ID', 'ACTUAL_DATA_DIR'] as const;

/** Reads the Actual settings from the environment, or throws a message naming the first one missing. None has a default. */
export function actualEnv(env: NodeJS.ProcessEnv): ActualEnv {
  for (const name of REQUIRED) if (!env[name]) throw new Error(`Set ${name}.`);
  return {
    ACTUAL_SERVER_URL: env.ACTUAL_SERVER_URL!, ACTUAL_PASSWORD: env.ACTUAL_PASSWORD!, ACTUAL_BUDGET_ID: env.ACTUAL_BUDGET_ID!,
    ACTUAL_DATA_DIR: env.ACTUAL_DATA_DIR!, ACTUAL_ENCRYPTION_PASSWORD: env.ACTUAL_ENCRYPTION_PASSWORD || undefined,
  };
}

interface AqlTxn {
  id: string;
  account: string;
  date: string;
  amount: number;
  imported_id: string | null;
  starting_balance_flag: boolean | number | null;
  tombstone: boolean | number | null;
  parent_id: string | null;
  is_parent: boolean | number | null;
}

/** Replaces every secret in a message, so an error from the API never carries one. */
function scrubber(secrets: (string | undefined)[]) {
  const live = secrets.filter((s): s is string => !!s && s.length >= 3);
  return (text: string) => live.reduce((t, s) => t.split(s).join('***'), text);
}

/**
 * Connects to an Actual sync server and opens the budget, as an `ActualPort`. Every error is
 * rethrown with the passwords removed from its message.
 */
export async function openActual(env: ActualEnv): Promise<ActualPort> {
  const scrub = scrubber([env.ACTUAL_PASSWORD, env.ACTUAL_ENCRYPTION_PASSWORD]);
  const guard = async <T>(what: string, fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      throw new Error(scrub(`${what}: ${e instanceof Error ? e.message : String(e)}`));
    }
  };
  if (!existsSync(env.ACTUAL_DATA_DIR)) throw new Error(`ACTUAL_DATA_DIR points to ${env.ACTUAL_DATA_DIR}, which doesn't exist.`);
  const api = await import('@actual-app/api');
  await guard('Connecting to Actual', () => api.init({ dataDir: env.ACTUAL_DATA_DIR, serverURL: env.ACTUAL_SERVER_URL, password: env.ACTUAL_PASSWORD }));
  await guard('Opening the budget', () => api.downloadBudget(env.ACTUAL_BUDGET_ID, env.ACTUAL_ENCRYPTION_PASSWORD ? { password: env.ACTUAL_ENCRYPTION_PASSWORD } : undefined));

  const payeeId = async (name: string) => {
    const payees = await api.getPayees();
    return payees.find((p) => p.name === name)?.id ?? (await api.createPayee({ name }));
  };

  return {
    budgetId: env.ACTUAL_BUDGET_ID,
    accounts: () => guard('Reading accounts', async () =>
      (await api.getAccounts()).map((a) => ({ id: a.id, name: a.name, offbudget: !!a.offbudget, closed: !!a.closed }))),
    transactions: (accountId) => guard('Reading transactions', async () => {
      const query = api.q('transactions').filter({ account: accountId }).options({ splits: 'all' }).withDead().select('*');
      const { data } = (await api.aqlQuery(query)) as { data: AqlTxn[] };
      return data.map((t): ActualTxn => ({
        id: t.id, accountId: t.account, date: t.date, amount: t.amount, importedId: t.imported_id ?? null,
        startingBalance: !!t.starting_balance_flag, deleted: !!t.tombstone, parentId: t.parent_id ?? null, isParent: !!t.is_parent,
      }));
    }),
    categoryGroups: () => guard('Reading categories', async () =>
      (await api.getCategoryGroups()).map((g) => ({
        id: g.id, name: g.name, isIncome: !!g.is_income, categories: (g.categories ?? []).map((c) => ({ id: c.id, name: c.name })),
      }))),
    createCategoryGroup: (name) => guard('Creating a category group', () => api.createCategoryGroup({ name, is_income: false, hidden: false })),
    createCategory: (name, groupId, isIncome) => guard('Creating a category', () => api.createCategory({ name, group_id: groupId, is_income: isIncome, hidden: false })),
    createAccount: (a) => guard('Creating an account', () => api.createAccount({ name: a.name, offbudget: a.offbudget, closed: false })),
    closeAccount: (id) => guard('Closing an account', () => api.closeAccount(id)),
    addTransactions: (accountId, txns) => guard('Adding transactions', async () => {
      await api.addTransactions(accountId, txns.map((t) => ({
        date: t.date, amount: t.amount, imported_id: t.importedId, cleared: t.cleared,
        ...(t.payeeName ? { payee_name: t.payeeName } : {}),
        ...(t.importedPayee ? { imported_payee: t.importedPayee } : {}),
        ...(t.notes ? { notes: t.notes } : {}),
        ...(t.categoryId ? { category: t.categoryId } : {}),
        ...(t.subtransactions?.length ? {
          subtransactions: t.subtransactions.map((s) => ({ amount: s.amount, ...(s.categoryId ? { category: s.categoryId } : {}), ...(s.notes ? { notes: s.notes } : {}) })),
        } : {}),
      })), { learnCategories: false, runTransfers: false });
      // Pushed now, so actual_imported never records rows that only exist in the local cache.
      await api.sync();
    }),
    updateTransaction: (id, fields) => guard('Updating a transaction', async () => { await api.updateTransaction(id, fields); }),
    deleteTransaction: (id) => guard('Deleting a transaction', async () => { await api.deleteTransaction(id); }),
    tags: () => guard('Reading tags', async () => (await api.getTags()).map((t) => t.tag)),
    createTag: (name) => guard('Creating a tag', async () => { await api.createTag({ tag: name }); }),
    schedules: () => guard('Reading schedules', async () => (await api.getSchedules()).map((s) => ({ id: s.id, name: s.name ?? '' }))),
    createSchedule: (s) => guard('Creating a schedule', async () => api.createSchedule({
      name: s.name, posts_transaction: false, payee: await payeeId(s.payeeName), account: s.accountId, amount: s.amount, amountOp: 'isapprox',
      date: { frequency: s.frequency, interval: s.interval, start: s.start, ...(s.endDate ? { endMode: 'on_date', endDate: s.endDate } : { endMode: 'never' }) },
    })),
    balance: (accountId) => guard('Reading a balance', () => api.getAccountBalance(accountId)),
    close: async () => {
      // shutdown() swallows a failed sync, so changes are pushed first and a failure is reported.
      try {
        await guard('Sending changes to the server', () => api.sync());
      } finally {
        await api.shutdown().catch(() => {});
      }
    },
  };
}
