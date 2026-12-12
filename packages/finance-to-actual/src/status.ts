import type Database from 'better-sqlite3';

interface RunRow {
  id: number;
  command: string;
  started_at: string;
  outcome: string;
  counts: string;
  error: string | null;
}

function runLine(r: RunRow): string {
  const counts = Object.entries(JSON.parse(r.counts) as Record<string, number>).map(([k, v]) => `${k}=${v}`).join(' ');
  return `#${r.id} ${r.started_at} ${r.command} ${r.outcome}${counts ? ` ${counts}` : ''}${r.error ? ` — ${r.error}` : ''}`;
}

/** The last 10 runs, newest first; or, with a run id, that run and its events. */
export function statusText(db: Database.Database, runId?: number): string {
  if (runId === undefined) {
    const runs = db.prepare('SELECT id, command, started_at, outcome, counts, error FROM actual_runs ORDER BY id DESC LIMIT 10').all() as RunRow[];
    return runs.length ? `${runs.map(runLine).join('\n')}\n` : 'No runs yet.\n';
  }
  const run = db.prepare('SELECT id, command, started_at, outcome, counts, error FROM actual_runs WHERE id = ?').get(runId) as RunRow | undefined;
  if (!run) return `No run ${runId}.\n`;
  const events = db.prepare('SELECT level, kind, source, source_id, actual_id, message FROM actual_events WHERE run_id = ? ORDER BY id').all(runId) as
    { level: string; kind: string; source: string | null; source_id: string | null; actual_id: string | null; message: string }[];
  const lines = events.map((e) => {
    const subject = e.source ? ` ${e.source}:${e.source_id ?? ''}` : '';
    return `  ${e.level} ${e.kind}${subject}${e.actual_id ? ` (actual ${e.actual_id})` : ''}: ${e.message}`;
  });
  return `${[runLine(run), ...(lines.length ? lines : ['  no events'])].join('\n')}\n`;
}
