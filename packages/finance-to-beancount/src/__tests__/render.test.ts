import { latestBalances, readFinAccounts, readFinCategories, readFinTransactions } from '@boundarylabs/finance-tables';
import { describe, expect, it } from 'vitest';
import { assignNames } from '../names.ts';
import { renderLedger } from '../render.ts';
import { fixtureDb } from './fixture.ts';

function render() {
  const db = fixtureDb();
  const accounts = readFinAccounts(db);
  const categories = readFinCategories(db);
  return renderLedger({ accounts, categories, transactions: readFinTransactions(db), balances: latestBalances(db), names: assignNames({}, accounts, categories) });
}

const block = (text: string, marker: string) => text.split('\n\n').find((b) => b.includes(marker)) ?? '';

describe('renderLedger', () => {
  const files = render();
  const y2025 = files['2025.beancount'];

  it('writes main, accounts, balances and one file per year', () => {
    expect(Object.keys(files).sort()).toEqual(['2024.beancount', '2025.beancount', 'accounts.beancount', 'balances.beancount', 'main.beancount']);
    expect(files['main.beancount']).toContain('include "manual.beancount"');
    expect(files['main.beancount']).toContain('include "2024.beancount"');
  });

  it('renders a split as one transaction with a posting per child', () => {
    const split = block(y2025, 'source-id: "p1"');
    expect(split).toContain('Expenses:Food:Groceries');
    expect(split).toContain('60.00 USD');
    expect(split).toContain('Expenses:Food:Coffee-Shops');
    expect(split).toContain('-100.00 USD');
    expect(y2025).not.toContain('source-id: "c1"');
  });

  it('links group members', () => {
    expect(block(y2025, 'source-id: "g1"')).toContain('^lunchmoney-group-1010');
    expect(block(y2025, 'source-id: "g2"')).toContain('^lunchmoney-group-1010');
  });

  it('leaves out pending and removed rows', () => {
    expect(y2025).not.toContain('Example Pharmacy');
    expect(y2025).not.toContain('Removed Payee');
  });

  it('posts uncategorized rows to Expenses:Uncategorized and flags uncleared ones', () => {
    const t4 = block(y2025, 'source-id: "t4"');
    expect(t4).toMatch(/^2025-01-20 ! "Example Parking" ""/);
    expect(t4).toContain('Expenses:Uncategorized');
  });

  it('keeps metadata, tags and the base amount', () => {
    expect(block(files['2024.beancount'], 'source-id: "t1"')).toContain('original-payee: "EXAMPLE GROCER #12"');
    expect(block(y2025, 'source-id: "t5"')).toContain('base-amount: "-21.73 USD"');
    expect(block(y2025, 'source-id: "t6"')).toMatch(/#coffee #with-friends/);
    expect(block(files['2024.beancount'], 'source-id: "t0"')).toContain('"Example \\"Quoted\\" Payee" "line one line two"');
  });

  it('opens accounts with metadata and closes closed ones', () => {
    const accounts = files['accounts.beancount'];
    expect(accounts).toContain('open Liabilities:Example-Bank:Rewards-Card');
    expect(accounts).toContain('  source-id: "asset:2"');
    expect(accounts).toContain('2024-12-31 close Assets:Example-Bank:Old-Savings');
    expect(accounts).toContain('open Expenses:Uncategorized');
    expect(accounts).toContain('open Income:Salary');
  });

  it('asserts the latest liability balance as negative', () => {
    expect(files['balances.beancount']).toContain('2025-02-16 balance Liabilities:Example-Bank:Rewards-Card -500.00 USD');
  });

  it('renders byte-identical output twice', () => {
    expect(render()).toEqual(files);
  });
});
