import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FinCategory } from '@boundarylabs/finance-tables';
import { describe, expect, it } from 'vitest';
import { assignNames, loadNames, sanitizeSegment } from '../names.ts';

describe('sanitizeSegment', () => {
  it('follows Beancount account rules', () => {
    expect(sanitizeSegment('Food & Drink')).toBe('Food-Drink');
    expect(sanitizeSegment('2024 Taxes')).toBe('X2024-Taxes');
    expect(sanitizeSegment('Café ☕')).toBe('Cafe');
    expect(sanitizeSegment('groceries')).toBe('Groceries');
    expect(sanitizeSegment('☕☕')).toBe('Unnamed');
  });
});

const cat = (sourceId: string, name: string, groupName: string | null = 'Gifts'): FinCategory =>
  ({ source: 'lunchmoney', sourceId, name, groupName, isIncome: false, archived: false, extra: {} });

describe('assignNames', () => {
  it('suffixes names that sanitize alike', () => {
    const names = assignNames({}, [], [cat('1', 'Gifts/Charity'), cat('2', 'Gifts Charity')]);
    expect(names['lunchmoney|category|1']).toBe('Expenses:Gifts:Gifts-Charity');
    expect(names['lunchmoney|category|2']).toBe('Expenses:Gifts:Gifts-Charity-2');
  });

  it('keeps a stored name after a rename at the source', () => {
    const first = assignNames({}, [], [cat('1', 'Gifts')]);
    expect(assignNames(first, [], [cat('1', 'Presents')])['lunchmoney|category|1']).toBe('Expenses:Gifts:Gifts');
  });

  it('never gives a category the uncategorized account', () => {
    expect(assignNames({}, [], [cat('1', 'Uncategorized', null)])['lunchmoney|category|1']).toBe('Expenses:Uncategorized-2');
  });

  it('loads an edited names.json, and an empty map when there is none', () => {
    const dir = mkdtempSync(join(tmpdir(), 'names-'));
    expect(loadNames(join(dir, 'names.json'))).toEqual({});
    writeFileSync(join(dir, 'names.json'), JSON.stringify({ 'lunchmoney|category|1': 'Expenses:Gifts:Renamed' }));
    expect(assignNames(loadNames(join(dir, 'names.json')), [], [cat('1', 'Gifts')])['lunchmoney|category|1']).toBe('Expenses:Gifts:Renamed');
  });
});
