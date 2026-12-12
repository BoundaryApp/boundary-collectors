import { fromMinorUnits } from '@boundarylabs/finance-tables';
import type { FinAccount, FinBalance, FinCategory, FinTransaction } from '@boundarylabs/finance-tables';
import { accountKey, categoryKey, UNCATEGORIZED } from './names.ts';
import type { Names } from './names.ts';

export interface LedgerInput {
  accounts: FinAccount[];
  categories: FinCategory[];
  transactions: FinTransaction[];
  balances: FinBalance[];
  names: Names;
}

const EPOCH = '1970-01-01';
const str = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\s*[\r\n]+\s*/g, ' ')}"`;
const tagText = (s: string) => s.replace(/[^A-Za-z0-9\-_/.]+/g, '-').replace(/^-+|-+$/g, '') || 'tag';
const money = (minor: number, currency: string) => `${fromMinorUnits(minor, currency)} ${currency}`;
const rowKey = (t: { source: string; sourceId: string }) => `${t.source}|${t.sourceId}`;
const byOrder = (a: FinTransaction, b: FinTransaction) =>
  a.date.localeCompare(b.date) || a.source.localeCompare(b.source) || a.sourceId.localeCompare(b.sourceId);
const nextDay = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

/**
 * The ledger's generated files, file name to content. The same input always gives the same bytes:
 * nothing depends on the time of the export.
 */
export function renderLedger(input: LedgerInput): Record<string, string> {
  const { names } = input;
  const accountName = (source: string, sourceId: string) => {
    const name = names[accountKey({ source, sourceId })];
    if (!name) throw new Error(`No ledger name for account ${source} ${sourceId}`);
    return name;
  };
  const categoryName = (source: string, sourceId: string | null) =>
    (sourceId === null ? undefined : names[categoryKey(source, sourceId)]) ?? UNCATEGORIZED;

  const all = new Map(input.transactions.map((t) => [rowKey(t), t]));
  const live = input.transactions.filter((t) => t.status !== 'pending' && !t.removedAt);
  const children = new Map<string, FinTransaction[]>();
  for (const t of live) {
    if (t.parentSourceId === null) continue;
    const key = `${t.source}|${t.parentSourceId}`;
    children.set(key, [...(children.get(key) ?? []), t]);
  }
  // A child is rendered inside its parent; on its own only when the source has no parent row.
  const top = live.filter((t) => t.parentSourceId === null || !all.has(`${t.source}|${t.parentSourceId}`)).sort(byOrder);

  const firstUse = new Map<string, string>();
  const lastUse = new Map<string, string>();
  const use = (name: string, date: string) => {
    if (!firstUse.has(name) || date < firstUse.get(name)!) firstUse.set(name, date);
    if (!lastUse.has(name) || date > lastUse.get(name)!) lastUse.set(name, date);
  };

  const years = new Map<string, string[]>();
  for (const t of top) {
    const account = accountName(t.source, t.accountSourceId);
    const postings: [string, number][] = [[account, t.amount]];
    const kids = (children.get(rowKey(t)) ?? []).sort(byOrder);
    if (kids.length) {
      for (const c of kids) postings.push([categoryName(c.source, c.categorySourceId), -c.amount]);
      const rest = t.amount - kids.reduce((sum, c) => sum + c.amount, 0);
      if (rest !== 0) postings.push([UNCATEGORIZED, -rest]);
    } else {
      postings.push([categoryName(t.source, t.categorySourceId), -t.amount]);
    }
    const marks = [...new Set(t.tags.map((tag) => `#${tagText(tag)}`))];
    if (t.groupSourceId !== null) marks.push(`^${tagText(`${t.source}-group-${t.groupSourceId}`)}`);
    const lines = [
      `${t.date} ${t.status === 'cleared' ? '*' : '!'} ${str(t.payee)} ${str(t.notes ?? '')}${marks.length ? ` ${marks.join(' ')}` : ''}`,
      `  source: ${str(t.source)}`,
      `  source-id: ${str(t.sourceId)}`,
    ];
    if (t.originalPayee) lines.push(`  original-payee: ${str(t.originalPayee)}`);
    if (t.baseAmount !== null && t.baseCurrency) lines.push(`  base-amount: ${str(money(t.baseAmount, t.baseCurrency))}`);
    for (const [name, amount] of postings) {
      lines.push(`  ${name}  ${money(amount, t.currency)}`);
      use(name, t.date);
    }
    const year = t.date.slice(0, 4);
    years.set(year, [...(years.get(year) ?? []), lines.join('\n')]);
  }

  const opens: { name: string; date: string; close: string | null; meta: [string, string][] }[] = [];
  const seen = new Set<string>();
  const open = (name: string, date: string, close: string | null, meta: [string, string][]) => {
    if (seen.has(name)) return;
    seen.add(name);
    opens.push({ name, date, close, meta });
  };
  const closes = new Map<string, string>();
  for (const a of input.accounts) {
    const name = accountName(a.source, a.sourceId);
    const dates = [a.openedOn, firstUse.get(name)].filter((d): d is string => !!d).sort();
    const close = a.closedOn ? [a.closedOn, lastUse.get(name) ?? a.closedOn].sort()[1] : null;
    if (close) closes.set(name, close);
    open(name, dates[0] ?? EPOCH, close, [['name', a.name], ['source', a.source], ['source-id', a.sourceId]]);
  }
  for (const c of input.categories) {
    const name = categoryName(c.source, c.sourceId);
    open(name, firstUse.get(name) ?? EPOCH, null, [['name', c.name], ['source', c.source], ['source-id', c.sourceId]]);
  }
  open(UNCATEGORIZED, firstUse.get(UNCATEGORIZED) ?? EPOCH, null, []);
  opens.sort((a, b) => a.name.localeCompare(b.name));
  const accountLines: string[] = [];
  for (const o of opens) {
    accountLines.push([`${o.date} open ${o.name}`, ...o.meta.map(([k, v]) => `  ${k}: ${str(v)}`)].join('\n'));
  }
  for (const o of opens) if (o.close) accountLines.push(`${o.close} close ${o.name}`);

  const balanceLines: string[] = [];
  for (const b of [...input.balances].sort((x, y) => x.source.localeCompare(y.source) || x.accountSourceId.localeCompare(y.accountSourceId))) {
    const name = names[accountKey({ source: b.source, sourceId: b.accountSourceId })];
    const date = nextDay(b.asOf.slice(0, 10));
    if (!name || (closes.has(name) && closes.get(name)! < date)) continue;
    balanceLines.push(`${date} balance ${name} ${money(b.balance, b.currency)}`);
  }

  const currencies = new Map<string, number>();
  for (const a of input.accounts) currencies.set(a.currency, (currencies.get(a.currency) ?? 0) + 1);
  const operating = [...currencies].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
  const yearNames = [...years.keys()].sort();
  const files: Record<string, string> = {
    'main.beancount': [
      '; Written by finance-to-beancount. Every file but manual.beancount and names.json is rewritten on each export.',
      'option "title" "Finance"',
      ...(operating ? [`option "operating_currency" ${str(operating)}`] : []),
      '',
      'include "accounts.beancount"',
      ...yearNames.map((y) => `include "${y}.beancount"`),
      'include "balances.beancount"',
      'include "manual.beancount"',
      '',
    ].join('\n'),
    'accounts.beancount': `${accountLines.join('\n\n')}\n`,
    'balances.beancount': balanceLines.length ? `${balanceLines.join('\n')}\n` : '',
  };
  for (const y of yearNames) files[`${y}.beancount`] = `${years.get(y)!.join('\n\n')}\n`;
  return files;
}
