import { fromMinorUnits } from '@boundarylabs/finance-tables';
import type { ImportPlan } from './importPlan.ts';
import type { SchedulePlan } from './recurring.ts';
import type { BalanceChange } from './startingBalance.ts';

export interface AccountBalancePlan {
  change: BalanceChange | null;
  warnings: string[];
}

const money = (minor: number) => fromMinorUnits(minor, 'USD');

function balanceLine(change: BalanceChange): string {
  if (change.kind === 'adjust') return `starting balance ${money(change.from.amount)} on ${change.from.date} → ${money(change.to.amount)} on ${change.to.date}`;
  if (change.kind === 'create') return `create a starting balance of ${money(change.amount)} on ${change.date}`;
  return `starting balance added by finance-to-actual → ${money(change.to.amount)} on ${change.to.date}`;
}

/** The plan `sync` and `recurring` show before asking to write. */
export function planText(plan: ImportPlan | null, balances: Map<string, AccountBalancePlan>, schedules: SchedulePlan | null, names: Map<string, string> = new Map()): string {
  const lines: string[] = [];
  const name = (id: string) => names.get(id) ?? id;
  const shown = new Set<string>();
  for (const a of plan?.accounts ?? []) {
    const range = a.add.length ? `add ${a.add.length}, ${a.firstDate} to ${a.lastDate}` : 'nothing to add';
    lines.push(`${name(a.actualAccountId)}: ${range}, ${a.cutoff ? `cutoff ${a.cutoff}` : 'no cutoff'} (${a.key.replace('|', ' ')})`);
    if (a.pastCutoffAlreadyImported) lines.push(`  ${a.pastCutoffAlreadyImported} imported earlier fall on or after the cutoff; they stay in Actual`);
    const b = shown.has(a.actualAccountId) ? undefined : balances.get(a.actualAccountId);
    shown.add(a.actualAccountId);
    if (b?.change) lines.push(`  ${balanceLine(b.change)}`);
    for (const w of b?.warnings ?? []) lines.push(`  warning: ${w}`);
  }
  for (const [id, b] of balances) {
    if (shown.has(id) || (!b.change && !b.warnings.length)) continue;
    lines.push(`${name(id)}:`);
    if (b.change) lines.push(`  ${balanceLine(b.change)}`);
    for (const w of b.warnings) lines.push(`  warning: ${w}`);
  }
  if (plan) {
    const skipped = Object.entries(plan.skipped).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`);
    lines.push(`Skipped: ${skipped.length ? skipped.join(', ') : 'none'}`);
    if (plan.errors.length) {
      lines.push('Errors:');
      for (const e of plan.errors) lines.push(`  ${e.source} ${e.sourceId}: ${e.message}`);
    }
  }
  if (schedules) {
    const reasons = new Map<string, number>();
    for (const s of schedules.skipped) reasons.set(s.reason, (reasons.get(s.reason) ?? 0) + 1);
    const skipped = [...reasons].map(([r, n]) => `${r} ${n}`).join(', ');
    lines.push(`Schedules: create ${schedules.create.length}${skipped ? `; skipped ${skipped}` : ''}`);
    for (const s of schedules.create) lines.push(`  ${s.name}: ${money(s.amount)} ${s.frequency}${s.interval > 1 ? ` every ${s.interval}` : ''} from ${s.start} in ${name(s.accountId)}`);
  }
  return lines.join('\n');
}
