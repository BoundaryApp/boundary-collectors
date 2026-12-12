import type { FinCategory } from '@boundarylabs/finance-tables';
import { expect, it } from 'vitest';
import { ensureCategories } from '../categories.ts';
import { fakeActual } from '../testing/fakeActual.ts';

const cat = (sourceId: string, name: string, groupName: string | null, isIncome = false): FinCategory =>
  ({ source: 'lunchmoney', sourceId, name, groupName, isIncome, archived: false, extra: {} });

it('matches existing categories and groups by name in any case and group, and creates the rest', async () => {
  const port = fakeActual({
    groups: [
      { id: 'g-income', name: 'Income', isIncome: true, categories: [{ id: 'c-income', name: 'Income' }] },
      { id: 'g-food', name: 'Food', isIncome: false, categories: [{ id: 'c-groc', name: 'Groceries' }] },
      { id: 'g-fun', name: 'Fun', isIncome: false, categories: [{ id: 'c-dine', name: 'dining' }] },
    ],
  });
  const ids = await ensureCategories(port, [
    cat('10', 'groceries', 'food'), cat('11', 'Coffee Shops', 'FOOD'), cat('12', 'Salary', null, true), cat('13', 'Dining', 'Food'), cat('14', 'Gifts', 'Giving'),
  ]);
  expect(ids.get('lunchmoney|10')).toBe('c-groc');
  expect(ids.get('lunchmoney|13')).toBe('c-dine');
  expect(port.state.groups.find((g) => g.id === 'g-food')!.categories.map((c) => c.name)).toEqual(['Groceries', 'Coffee Shops']);
  expect(port.state.groups.find((g) => g.id === 'g-income')!.categories.map((c) => c.name)).toEqual(['Income', 'Salary']);
  expect(port.state.groups.find((g) => g.name === 'Giving')!.categories.map((c) => c.name)).toEqual(['Gifts']);
  expect(port.state.calls.filter((c) => c.startsWith('create'))).toEqual(['createCategory Coffee Shops', 'createCategory Salary', 'createCategoryGroup Giving', 'createCategory Gifts']);
  // A second run creates nothing.
  await ensureCategories(port, [cat('10', 'groceries', 'food'), cat('11', 'Coffee Shops', 'FOOD'), cat('14', 'Gifts', 'Giving')]);
  expect(port.state.calls.filter((c) => c.startsWith('create'))).toHaveLength(4);
});

it('creates income categories as income, and reuses a same-named group of the other kind without a clash', async () => {
  const port = fakeActual();
  const ids = await ensureCategories(port, [cat('20', 'Bonus', null, true), cat('21', 'Payroll fees', 'income')]);
  const income = port.state.groups.find((g) => g.isIncome)!;
  expect(port.state.categoryKinds.get(ids.get('lunchmoney|20')!)).toBe(true);
  expect(port.state.categoryKinds.get(ids.get('lunchmoney|21')!)).toBe(false);
  expect(income.categories.map((c) => c.name)).toEqual(['Income', 'Bonus']);
  expect(port.state.groups.find((g) => g.name === 'income (expenses)')!.categories.map((c) => c.name)).toEqual(['Payroll fees']);
});
