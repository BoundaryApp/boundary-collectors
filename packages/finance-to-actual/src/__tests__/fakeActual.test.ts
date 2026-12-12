import { expect, it } from 'vitest';
import { fakeActual } from '../testing/fakeActual.ts';

const txn = { date: '2025-01-08', amount: -10000, payeeName: 'Example Warehouse', importedPayee: null, notes: null, categoryId: null, cleared: true, importedId: 'lunchmoney:1002' };

it('adds a split as one parent and its children', async () => {
  const fake = fakeActual({ accounts: [{ id: 'a1', name: 'Checking', offbudget: false, closed: false }] });
  await fake.addTransactions('a1', [{ ...txn, subtransactions: [{ amount: -6000, categoryId: 'c1', notes: null }, { amount: -4000, categoryId: 'c2', notes: null }] }]);
  const rows = await fake.transactions('a1');
  const parent = rows.find((r) => r.isParent)!;
  expect(parent).toMatchObject({ amount: -10000, importedId: 'lunchmoney:1002', parentId: null });
  expect(rows.filter((r) => r.parentId === parent.id).map((r) => r.amount)).toEqual([-6000, -4000]);
  expect(await fake.balance('a1')).toBe(-10000);
});

it('returns deleted rows and leaves them out of the balance', async () => {
  const fake = fakeActual({ accounts: [{ id: 'a1', name: 'Checking', offbudget: false, closed: false }] });
  await fake.addTransactions('a1', [txn]);
  const [row] = await fake.transactions('a1');
  await fake.deleteTransaction(row.id);
  expect((await fake.transactions('a1'))[0].deleted).toBe(true);
  expect(await fake.balance('a1')).toBe(0);
});

it('records calls and can fail one account', async () => {
  const fake = fakeActual({ accounts: [{ id: 'a1', name: 'Checking', offbudget: false, closed: false }], failAddFor: ['a1'] });
  await expect(fake.addTransactions('a1', [txn])).rejects.toThrow('fake failure for a1');
  expect(fake.state.calls).toContain('addTransactions a1 1');
});
