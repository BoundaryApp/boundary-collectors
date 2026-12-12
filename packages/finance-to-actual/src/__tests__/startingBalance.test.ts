import { describe, expect, it } from 'vitest';
import type { NewActualTxn } from '../port.ts';
import { applyStartingBalance, overlapWarning, planStartingBalance, undoBalance } from '../startingBalance.ts';
import { startRun } from '../state.ts';
import { fakeActual } from '../testing/fakeActual.ts';
import { emptyDb, finAccount, NOW } from './helpers.ts';

const imported = (id: string, date: string, amount: number): NewActualTxn =>
  ({ date, amount, payeeName: 'Example Payee', importedPayee: null, notes: null, categoryId: null, cleared: true, importedId: `lunchmoney:${id}` });

function setup(flagged = 1) {
  const db = emptyDb([finAccount('asset:1', 'Checking')]);
  const port = fakeActual({
    accounts: [{ id: 'a1', name: 'Checking', offbudget: false, closed: false }],
    txns: [
      ...Array.from({ length: flagged }, () => ({ accountId: 'a1', date: '2025-03-01', amount: 100000, startingBalance: true })),
      { accountId: 'a1', date: '2025-03-05', amount: -2500, importedId: 'bank-1' },
    ],
  });
  const runId = startRun(db, 'sync', 'budget-1', NOW);
  const step = async () => {
    const change = await planStartingBalance(db, port, 'budget-1', 'a1');
    if (change) await applyStartingBalance(db, port, 'budget-1', 'a1', change, runId);
    return change;
  };
  return { db, port, step };
}
const flaggedRow = (port: ReturnType<typeof fakeActual>) => port.state.txns.find((t) => t.startingBalance)!;

describe('starting balances', () => {
  it('moves the starting balance before imported history so the balance is unchanged', async () => {
    const { port, step } = setup();
    const before = await port.balance('a1');
    await port.addTransactions('a1', [imported('t1', '2024-06-05', -20000), imported('t2', '2024-07-01', -10000)]);
    const change = await step();
    expect(change).toMatchObject({ kind: 'adjust', from: { amount: 100000, date: '2025-03-01' }, to: { amount: 130000, date: '2024-06-04' } });
    expect(flaggedRow(port)).toMatchObject({ amount: 130000, date: '2024-06-04' });
    expect(await port.balance('a1')).toBe(before);
    expect(await step()).toBeNull();
  });

  it('recomputes from the recorded original after more imports, and converges after an interrupted run', async () => {
    const { port, step } = setup();
    await port.addTransactions('a1', [imported('t1', '2024-06-05', -30000)]);
    await step();
    // Interrupted: transactions added, no adjustment applied.
    await port.addTransactions('a1', [imported('t3', '2024-05-01', -5000)]);
    expect(await step()).toMatchObject({ kind: 'adjust', to: { amount: 135000, date: '2024-04-30' } });
    expect(await step()).toBeNull();
  });

  it('ignores deleted imports in the sum', async () => {
    const { port, step } = setup();
    await port.addTransactions('a1', [imported('t1', '2024-06-05', -30000), imported('t2', '2024-06-10', -1000)]);
    await step();
    await port.deleteTransaction(port.state.txns.find((t) => t.importedId === 'lunchmoney:t2')!.id);
    expect(await step()).toMatchObject({ kind: 'adjust', to: { amount: 130000 } });
  });

  it('creates its own starting balance when there are two flagged rows, leaving the balance unchanged', async () => {
    const { port, step } = setup(2);
    const before = await port.balance('a1');
    await port.addTransactions('a1', [imported('t1', '2024-06-05', -30000)]);
    const change = await step();
    expect(change).toMatchObject({ kind: 'create', amount: 30000, date: '2024-06-04' });
    expect(change!.warning).toContain('2 starting balances');
    expect(await port.balance('a1')).toBe(before);
    expect(port.state.txns.filter((t) => t.startingBalance).map((t) => t.amount)).toEqual([100000, 100000]);
    await port.addTransactions('a1', [imported('t2', '2024-06-01', -1000)]);
    expect(await step()).toMatchObject({ kind: 'update-created', to: { amount: 31000, date: '2024-05-31' } });
    expect(await port.balance('a1')).toBe(before);
  });

  it('undoes an adjustment, and deletes a starting balance it created', async () => {
    const adjusted = setup();
    await adjusted.port.addTransactions('a1', [imported('t1', '2024-06-05', -30000)]);
    await adjusted.step();
    expect(await undoBalance(adjusted.db, adjusted.port, 'budget-1', 'a1')).toBe('Restored the starting balance of a1 to 1000.00 on 2025-03-01.');
    expect(flaggedRow(adjusted.port)).toMatchObject({ amount: 100000, date: '2025-03-01' });
    expect(adjusted.db.prepare('SELECT undone_at FROM actual_balance_adjustments').pluck().get()).not.toBeNull();
    expect(await adjusted.step()).toBeNull();

    const created = setup(0);
    await created.port.addTransactions('a1', [imported('t1', '2024-06-05', -30000)]);
    await created.step();
    expect(await undoBalance(created.db, created.port, 'budget-1', 'a1')).toBe('Deleted the starting balance finance-to-actual created in a1.');
    expect(created.port.state.txns.find((t) => t.importedId === 'finance-to-actual:starting-balance:a1')!.deleted).toBe(true);
    await expect(undoBalance(created.db, created.port, 'budget-1', 'a1')).rejects.toThrow('has not changed');
  });

  it('warns when the cutoff is later than the starting balance', () => {
    expect(overlapWarning('2025-03-10', '2025-03-01')).not.toBeNull();
    expect(overlapWarning('2025-03-01', '2025-03-01')).toBeNull();
    expect(overlapWarning(null, '2025-03-01')).toBeNull();
  });
});
