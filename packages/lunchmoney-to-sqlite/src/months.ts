/** How many days back are always refetched: LM adds and edits recent transactions late. */
export const REFETCH_DAYS = 60;

const toMonth = (d: Date) => d.toISOString().slice(0, 7);

/** The first and last day of a `YYYY-MM` month. */
export function monthRange(month: string): { start: string; end: string } {
  const [y, m] = month.split('-').map(Number);
  return { start: `${month}-01`, end: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}

/**
 * The months a sync fetches, oldest first: every month from `since` to today's month when `full` or
 * before the first sync; otherwise from the month holding the day 60 days before today (or before
 * the end of the cursor month, when that is earlier), never earlier than `since`.
 */
export function monthsToFetch(args: { since: string; today: string; cursor: string | null; full: boolean }): string[] {
  let from = args.since;
  if (!args.full && args.cursor) {
    const cursorEnd = monthRange(args.cursor).end;
    const end = new Date(`${cursorEnd < args.today ? cursorEnd : args.today.slice(0, 10)}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() - REFETCH_DAYS);
    const windowStart = toMonth(end);
    if (windowStart > from) from = windowStart;
  }
  const last = args.today.slice(0, 7);
  const months: string[] = [];
  const d = new Date(`${from}-01T00:00:00Z`);
  while (toMonth(d) <= last) {
    months.push(toMonth(d));
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return months;
}
