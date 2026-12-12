import type Database from 'better-sqlite3';

export type RunOutcome = 'running' | 'ok' | 'error' | 'cancelled' | 'dry-run';

export interface RunEvent {
  level: 'info' | 'warn' | 'error';
  kind: string;
  source?: string;
  sourceId?: string;
  actualId?: string;
  message: string;
}

/** Creates the tables finance-to-actual keeps in the finance database. Safe to run on every open. */
export function applyActualSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS actual_runs (
      id INTEGER PRIMARY KEY,
      command TEXT NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      outcome TEXT NOT NULL,
      budget_id TEXT,
      counts TEXT NOT NULL DEFAULT '{}',
      error TEXT
    );
    CREATE TABLE IF NOT EXISTS actual_events (
      id INTEGER PRIMARY KEY,
      run_id INTEGER NOT NULL REFERENCES actual_runs (id),
      level TEXT NOT NULL,
      kind TEXT NOT NULL,
      source TEXT,
      source_id TEXT,
      actual_id TEXT,
      message TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS actual_account_map (
      source TEXT NOT NULL,
      account_source_id TEXT NOT NULL,
      budget_id TEXT NOT NULL,
      actual_account_id TEXT,
      cutoff_date TEXT,
      skipped INTEGER NOT NULL,
      include_foreign INTEGER NOT NULL,
      confirmed_at TEXT NOT NULL,
      PRIMARY KEY (source, account_source_id, budget_id)
    );
    CREATE TABLE IF NOT EXISTS actual_imported (
      budget_id TEXT NOT NULL,
      source TEXT NOT NULL,
      source_id TEXT NOT NULL,
      actual_id TEXT,
      run_id INTEGER NOT NULL,
      imported_at TEXT NOT NULL,
      PRIMARY KEY (budget_id, source, source_id)
    );
    CREATE TABLE IF NOT EXISTS actual_balance_adjustments (
      budget_id TEXT NOT NULL,
      actual_account_id TEXT NOT NULL,
      original_amount INTEGER NOT NULL,
      original_date TEXT,
      created_by_tool INTEGER NOT NULL,
      first_run_id INTEGER NOT NULL,
      undone_at TEXT,
      PRIMARY KEY (budget_id, actual_account_id)
    );
    CREATE TABLE IF NOT EXISTS actual_schedule_map (
      source TEXT NOT NULL,
      source_id TEXT NOT NULL,
      budget_id TEXT NOT NULL,
      actual_schedule_id TEXT NOT NULL,
      run_id INTEGER NOT NULL,
      PRIMARY KEY (source, source_id, budget_id)
    );
  `);
}

export function startRun(db: Database.Database, command: string, budgetId: string | null, now: Date): number {
  return Number(db.prepare("INSERT INTO actual_runs (command, started_at, outcome, budget_id) VALUES (?, ?, 'running', ?)").run(command, now.toISOString(), budgetId).lastInsertRowid);
}

export function finishRun(db: Database.Database, id: number, outcome: Exclude<RunOutcome, 'running'>, counts: Record<string, number>, error: string | null, now: Date): void {
  db.prepare('UPDATE actual_runs SET ended_at = ?, outcome = ?, counts = ?, error = ? WHERE id = ?').run(now.toISOString(), outcome, JSON.stringify(counts), error, id);
}

export function logEvent(db: Database.Database, runId: number, e: RunEvent): void {
  db.prepare('INSERT INTO actual_events (run_id, level, kind, source, source_id, actual_id, message) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(runId, e.level, e.kind, e.source ?? null, e.sourceId ?? null, e.actualId ?? null, e.message);
}
