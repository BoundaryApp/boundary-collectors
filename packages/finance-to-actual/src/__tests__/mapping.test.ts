import { describe, expect, it } from 'vitest';
import { currentMapping, proposeCutoff, proposeMappings, runMap } from '../mapping.ts';
import type { ActualTxn } from '../port.ts';
import { fakeActual } from '../testing/fakeActual.ts';
import { emptyDb, finAccount, NOW, pick, scripted } from './helpers.ts';

const row = (over: Partial<ActualTxn>): ActualTxn => ({
  id: 'x', accountId: 'a1', date: '2025-01-01', amount: 0, importedId: null, startingBalance: false, deleted: false, parentId: null, isParent: false, ...over,
});

describe('proposeMappings', () => {
  it('matches on name plus institution, only above 0.7', () => {
    const fin = [finAccount('asset:1', 'Everyday Checking', { institution: 'Example Credit Union' }), finAccount('asset:2', 'Wallet')];
    const actual = [{ id: 'a1', name: 'Example Credit Union Everyday Checking', offbudget: false, closed: false }, { id: 'a2', name: 'Savings', offbudget: false, closed: true }];
    const [first, second] = proposeMappings(fin, actual);
    expect(first.match?.id).toBe('a1');
    expect(first.score).toBe(1);
    expect(second.match).toBeNull();
  });
});

describe('proposeCutoff', () => {
  it('skips starting balances, deleted rows and rows this tool imported', () => {
    const txns = [
      row({ date: '2024-01-01', startingBalance: true }),
      row({ date: '2024-02-01', deleted: true, importedId: 'bank-0' }),
      row({ date: '2024-03-01', importedId: 'lunchmoney:1001' }),
      row({ date: '2024-03-15', importedId: 'finance-to-actual:starting-balance:a1' }),
      row({ date: '2024-05-01', importedId: 'bank-2' }),
      row({ date: '2024-04-01', importedId: null }),
    ];
    expect(proposeCutoff(txns, ['lunchmoney'])).toBe('2024-04-01');
    expect(proposeCutoff([row({ startingBalance: true })], ['lunchmoney'])).toBeNull();
  });
});

describe('runMap', () => {
  const accounts = [
    finAccount('asset:1', 'Everyday Checking', { institution: 'Example Credit Union' }),
    finAccount('asset:3', 'Old Savings', { closedOn: '2024-12-31', excludedFromTotals: true }),
    finAccount('asset:9', 'Euro Account', { currency: 'EUR' }),
    finAccount('none', 'No account'),
  ];
  const actualInit = () => ({
    accounts: [{ id: 'a1', name: 'Example Credit Union Everyday Checking', offbudget: false, closed: false }],
    txns: [
      { accountId: 'a1', date: '2024-12-01', amount: 100000, startingBalance: true },
      { accountId: 'a1', date: '2025-01-10', amount: -500, importedId: 'bank-1' },
    ],
  });

  it('stores an accepted mapping, a created account, and skips foreign and declined accounts', async () => {
    const db = emptyDb(accounts);
    const port = fakeActual(actualInit());
    const prompter = scripted({ choose: [pick('Accept'), pick('Create'), pick('Skip')], text: [null], confirm: [false] });
    await runMap(db, port, prompter, { now: NOW, onlyUnmapped: false });
    const map = currentMapping(db, 'budget-1');
    expect(map.get('lunchmoney|asset:1')).toEqual({ actualAccountId: 'a1', cutoff: '2025-01-10', skipped: false, includeForeign: false });
    const created = port.state.accounts.find((a) => a.name === 'Old Savings')!;
    expect(created).toMatchObject({ offbudget: true, closed: true });
    expect(map.get('lunchmoney|asset:3')).toMatchObject({ actualAccountId: created.id, cutoff: null, skipped: false });
    expect(map.get('lunchmoney|asset:9')).toMatchObject({ actualAccountId: null, skipped: true });
    expect(map.get('lunchmoney|none')).toMatchObject({ skipped: true });
    expect(prompter.asked.some((q) => q.includes('include using base amounts?'))).toBe(true);
  });

  it('asks nothing for mapped accounts when only unmapped ones are wanted', async () => {
    const db = emptyDb(accounts);
    const port = fakeActual(actualInit());
    await runMap(db, port, scripted({ choose: [pick('Accept'), pick('Create'), pick('Skip')], text: [null], confirm: [false] }), { now: NOW, onlyUnmapped: false });
    const again = scripted();
    await runMap(db, port, again, { now: NOW, onlyUnmapped: true });
    expect(again.asked).toEqual([]);
  });

  it('proposes again for a different budget, showing the previous cutoff', async () => {
    const db = emptyDb(accounts);
    await runMap(db, fakeActual(actualInit()), scripted({ choose: [pick('Accept'), pick('Create'), pick('Skip')], text: [null], confirm: [false] }), { now: NOW, onlyUnmapped: false });
    const rebuilt = fakeActual({ ...actualInit(), budgetId: 'budget-2' });
    const prompter = scripted({ choose: [pick('Accept'), pick('Skip'), pick('Skip')], text: ['2025-01-05'], confirm: [false] });
    await runMap(db, rebuilt, prompter, { now: NOW, onlyUnmapped: true });
    expect(prompter.asked.find((q) => q.startsWith('text:'))).toContain('previous budget: 2025-01-10');
    expect(currentMapping(db, 'budget-2').get('lunchmoney|asset:1')?.cutoff).toBe('2025-01-05');
    expect(currentMapping(db, 'budget-1').get('lunchmoney|asset:1')?.cutoff).toBe('2025-01-10');
  });
});
