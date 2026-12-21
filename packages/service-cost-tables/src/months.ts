/** The UTC day of a date, `YYYY-MM-DD`. */
export const utcDay = (date: Date): string => date.toISOString().slice(0, 10);

/** The UTC month of a date, `YYYY-MM`. */
export const utcMonth = (date: Date): string => date.toISOString().slice(0, 7);

/** The month `count` months before `month`. */
export function monthsBefore(month: string, count: number): string {
  const [year, m] = month.split('-').map(Number);
  return utcMonth(new Date(Date.UTC(year, m - 1 - count, 1)));
}

export const firstDay = (month: string): string => `${month}-01`;

export function lastDay(month: string): string {
  const [year, m] = month.split('-').map(Number);
  return utcDay(new Date(Date.UTC(year, m, 0)));
}

/**
 * The last day of `month` that was over at `asOf`, which is what `service_costs.through` holds.
 * Null when no day of the month was over yet.
 */
export function lastFullDay(month: string, asOf: Date): string | null {
  const yesterday = utcDay(new Date(Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), asOf.getUTCDate() - 1)));
  if (yesterday < firstDay(month)) return null;
  return yesterday < lastDay(month) ? yesterday : lastDay(month);
}

/** Whether late charges can still reach last month: true through the 5th, in UTC. */
export const lateChargesPossible = (now: Date): boolean => now.getUTCDate() <= 5;
