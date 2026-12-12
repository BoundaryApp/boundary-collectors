import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { upsertFinTransaction } from '@boundarylabs/finance-tables';
import { describe, expect, it } from 'vitest';
import { actualEnv, openActual } from '../actualApi.ts';
import { runSync } from '../sync.ts';
import { emptyDb, finAccount, finTxn, NOW, scripted } from './helpers.ts';

/**
 * Runs against a real Actual server with a throwaway budget. Set FINANCE_ACTUAL_IT=1 and the
 * ACTUAL_* variables; the budget must hold an empty on-budget account named "IT Checking".
 */
describe.skipIf(process.env.FINANCE_ACTUAL_IT !== '1')('finance-to-actual against Actual', () => {
  it('imports once, splits, adjusts the starting balance, and does not re-add a deleted transaction', { timeout: 120_000 }, async () => {
    const env = actualEnv({ ...process.env, ACTUAL_DATA_DIR: process.env.ACTUAL_DATA_DIR || mkdtempSync(join(tmpdir(), 'actual-it-')) });
    const db = emptyDb([finAccount('asset:1', 'IT Checking')]);
    for (const t of [
      finTxn('it1', { date: '2024-06-05', amount: -2000 }),
      finTxn('it2', { date: '2024-06-10', amount: -10000 }),
      finTxn('it2a', { date: '2024-06-10', amount: -6000, parentSourceId: 'it2' }),
      finTxn('it2b', { date: '2024-06-10', amount: -4000, parentSourceId: 'it2' }),
      finTxn('it3', { date: '2024-06-15', amount: -300 }),
    ]) upsertFinTransaction(db, t, NOW);

    let port = await openActual(env);
    try {
      const account = (await port.accounts()).find((a) => a.name === 'IT Checking');
      if (!account) throw new Error('Create an account named "IT Checking" in the test budget first.');
      db.prepare(`INSERT INTO actual_account_map VALUES ('lunchmoney', 'asset:1', ?, ?, NULL, 0, 0, '2025-02-15')`).run(port.budgetId, account.id);
      const before = await port.balance(account.id);

      expect((await runSync(db, port, scripted(), { yes: true, dryRun: false, recurring: false, now: NOW })).outcome).toBe('ok');
      let txns = await port.transactions(account.id);
      const ours = txns.filter((t) => t.importedId?.startsWith('lunchmoney:') && !t.deleted);
      expect(ours.map((t) => t.importedId).sort()).toEqual(['lunchmoney:it1', 'lunchmoney:it2', 'lunchmoney:it3']);
      const parent = ours.find((t) => t.importedId === 'lunchmoney:it2')!;
      expect(txns.filter((t) => t.parentId === parent.id && !t.deleted).map((t) => t.amount).sort((a, b) => a - b)).toEqual([-6000, -4000]);
      expect(await port.balance(account.id)).toBe(before);

      await port.deleteTransaction(ours.find((t) => t.importedId === 'lunchmoney:it3')!.id);
      await port.close();
      port = await openActual(env);
      expect((await runSync(db, port, scripted(), { yes: true, dryRun: false, recurring: false, now: NOW })).outcome).toBe('ok');
      txns = await port.transactions(account.id);
      expect(txns.filter((t) => t.importedId === 'lunchmoney:it3').map((t) => t.deleted)).toEqual([true]);
      expect(txns.filter((t) => t.importedId === 'lunchmoney:it1')).toHaveLength(1);
    } finally {
      await port.close();
    }
  });
});
