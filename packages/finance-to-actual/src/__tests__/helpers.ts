import { applyFinanceSchema, upsertFinAccount } from '@boundarylabs/finance-tables';
import type { FinAccount, FinTransaction } from '@boundarylabs/finance-tables';
import Database from 'better-sqlite3';
import type { Prompter } from '../prompt.ts';
import { applyActualSchema } from '../state.ts';

export const NOW = new Date('2025-02-15T12:00:00Z');

export const finAccount = (sourceId: string, name: string, over: Partial<FinAccount> = {}): FinAccount => ({
  source: 'lunchmoney', sourceId, account: 'lunchmoney:9001', name, institution: null, kind: 'asset', subtype: null, currency: 'USD',
  mask: null, openedOn: null, closedOn: null, excludedFromTotals: false, extra: {}, ...over,
});

export const finTxn = (sourceId: string, over: Partial<FinTransaction> = {}): FinTransaction => ({
  source: 'lunchmoney', sourceId, accountSourceId: 'asset:1', date: '2024-06-05', amount: -1000, currency: 'USD', baseAmount: null,
  baseCurrency: null, payee: 'Example Payee', originalPayee: null, notes: null, categorySourceId: null, status: 'cleared',
  parentSourceId: null, groupSourceId: null, tags: [], extra: {}, ...over,
});

export function emptyDb(accounts: FinAccount[] = []): Database.Database {
  const db = new Database(':memory:');
  applyFinanceSchema(db);
  applyActualSchema(db);
  for (const a of accounts) upsertFinAccount(db, a, NOW);
  return db;
}

/** A prompter that answers from queues and records every question. */
export function scripted(answers: { choose?: (number | ((options: string[]) => number))[]; text?: (string | null)[]; confirm?: boolean[] } = {}) {
  const asked: string[] = [];
  const choose = [...(answers.choose ?? [])];
  const text = [...(answers.text ?? [])];
  const confirm = [...(answers.confirm ?? [])];
  const prompter: Prompter & { asked: string[] } = {
    asked,
    async choose(question, options) {
      asked.push(`choose: ${question} [${options.join(' | ')}]`);
      if (!choose.length) throw new Error(`Unexpected question: ${question}`);
      const a = choose.shift()!;
      return typeof a === 'function' ? a(options) : a;
    },
    async text(question, initial) {
      asked.push(`text: ${question} (${initial})`);
      if (!text.length) throw new Error(`Unexpected question: ${question}`);
      return text.shift() ?? initial;
    },
    async confirm(question) {
      asked.push(`confirm: ${question}`);
      if (!confirm.length) throw new Error(`Unexpected question: ${question}`);
      return confirm.shift()!;
    },
    say() {},
  };
  return prompter;
}

/** The index of the first option starting with `prefix`. */
export const pick = (prefix: string) => (options: string[]) => {
  const i = options.findIndex((o) => o.startsWith(prefix));
  if (i < 0) throw new Error(`No option starting ${prefix}: ${options.join(' | ')}`);
  return i;
};
