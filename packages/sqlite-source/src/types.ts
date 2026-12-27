import type Database from 'better-sqlite3';

export interface Gap {
  message: string;
  fix?: string;
}

export interface SyncArgs<C, O> {
  db: Database.Database;
  credentials: C;
  options: O;
  log: (message: string, data?: Record<string, unknown>) => void;
  fetch?: typeof fetch;
  now?: () => Date;
}

/** The account a sync reached. */
export interface SourceAccount {
  /** A stable id, `<source>:<something>`. */
  account: string;
  displayName: string;
}

export interface SyncResult<A extends SourceAccount = SourceAccount> {
  accounts: A[];
  gaps?: Gap[];
}

export interface DataSourceManifest {
  id: string;
  displayName: string;
  kind: 'data-source';
  credentials: { name: string; env: string; purpose: string; access: 'read' | 'write' }[];
  /** Files or folders the source reads, each from an environment variable. None has a default. */
  inputs?: { name: string; env: string; purpose: string; kind: 'file' | 'directory' }[];
  sync: { everyMinutes: number };
  tables: string[];
  actions: string[];
}

export interface DataSource<C, O = Record<string, never>, A extends SourceAccount = SourceAccount> {
  manifest: DataSourceManifest;
  sync(args: SyncArgs<C, O>): Promise<SyncResult<A>>;
}
