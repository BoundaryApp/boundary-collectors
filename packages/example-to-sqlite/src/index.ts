import { readFileSync } from 'node:fs';
import { readCursor, writeCursor } from '@boundarylabs/sqlite-source';
import type { DataSource, DataSourceManifest } from '@boundarylabs/sqlite-source';
import type Database from 'better-sqlite3';
import manifest from '../datasource.json' with { type: 'json' };

export interface ExampleOptions {
  /** The export file, from the `export` input. */
  export: string;
}

interface ExportFile {
  account: string;
  displayName: string;
  entries: { id: string; at: string; title: string }[];
}

/** Creates `example_entries`. Each sync runs it first. */
export function applyExampleSchema(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS example_entries (
    account TEXT NOT NULL,
    id TEXT NOT NULL,
    at TEXT NOT NULL,
    title TEXT NOT NULL,
    synced_at TEXT NOT NULL,
    PRIMARY KEY (account, id)
  )`);
}

const example: DataSource<Record<string, never>, ExampleOptions> = {
  manifest: manifest as DataSourceManifest,

  async sync({ db, options, now = () => new Date() }) {
    const at = now();
    const file = JSON.parse(readFileSync(options.export, 'utf8')) as ExportFile;
    applyExampleSchema(db);
    const cursor = { source: 'example', account: file.account, key: 'entries' };
    const since = readCursor(db, cursor);
    const fresh = file.entries.filter((e) => since === null || e.at > since).sort((a, b) => a.at.localeCompare(b.at));
    const insert = db.prepare(
      'INSERT OR REPLACE INTO example_entries (account, id, at, title, synced_at) VALUES (?, ?, ?, ?, ?)'
    );
    db.transaction(() => {
      for (const e of fresh) insert.run(file.account, e.id, e.at, e.title, at.toISOString());
      if (fresh.length) writeCursor(db, { ...cursor, value: fresh.at(-1)!.at }, at);
    })();
    return { accounts: [{ account: file.account, displayName: file.displayName }] };
  },
};

export default example;
