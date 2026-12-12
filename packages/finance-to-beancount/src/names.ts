import { existsSync, readFileSync } from 'node:fs';
import type { FinAccount, FinCategory } from '@boundarylabs/finance-tables';

/** Ledger account names keyed `<source>|account|<source_id>` or `<source>|category|<source_id>`. */
export type Names = Record<string, string>;

export const UNCATEGORIZED = 'Expenses:Uncategorized';

export const accountKey = (a: { source: string; sourceId: string }) => `${a.source}|account|${a.sourceId}`;
export const categoryKey = (source: string, sourceId: string) => `${source}|category|${sourceId}`;

export function loadNames(path: string): Names {
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Names) : {};
}

/**
 * One account-name component by Beancount's rules: ASCII letters, digits and hyphens, starting
 * with a capital letter.
 */
export function sanitizeSegment(s: string): string {
  const ascii = s.normalize('NFKD').replace(/[^\x00-\x7f]/g, '');
  const dashed = ascii.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (!dashed) return 'Unnamed';
  const first = dashed[0].toUpperCase() + dashed.slice(1);
  return /^[0-9]/.test(first) ? `X${first}` : first;
}

const join = (...parts: (string | null)[]) => parts.filter((p) => p !== null && p !== '').map((p) => sanitizeSegment(p!)).join(':');

/**
 * Keeps every stored name and gives each new account and category one, adding `-2`, `-3` to the
 * last component when it would equal a name already given. Order is fixed, so the result is too.
 */
export function assignNames(names: Names, accounts: FinAccount[], categories: FinCategory[]): Names {
  const out: Names = { ...names };
  const taken = new Set([UNCATEGORIZED, ...Object.values(out)]);
  const give = (key: string, root: string, wanted: string) => {
    if (out[key]) return;
    const base = `${root}:${wanted}`;
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;
    out[key] = name;
    taken.add(name);
  };
  const bySource = <T extends { source: string; sourceId: string }>(rows: T[]) =>
    [...rows].sort((a, b) => a.source.localeCompare(b.source) || a.sourceId.localeCompare(b.sourceId));
  for (const a of bySource(accounts)) give(accountKey(a), a.kind === 'liability' ? 'Liabilities' : 'Assets', join(a.institution, a.name));
  for (const c of bySource(categories)) give(categoryKey(c.source, c.sourceId), c.isIncome ? 'Income' : 'Expenses', join(c.groupName, c.name));
  return out;
}
