# @boundarylabs/sqlite-source

The contract every `*-to-sqlite` source follows, and the helpers they share. A source exports a `DataSource`: a manifest (`datasource.json`) and a `sync` function that writes into an open `better-sqlite3` database. `better-sqlite3` is a peer dependency.

A source keeps the provider's raw objects in a table of its own, written with `writeRawObjects`, and documents its other tables in its README.

```bash
npm install @boundarylabs/sqlite-source
```

## The CLI

Every source ships `<id>-to-sqlite sync <file.db>`, built with `runSourceCli`:

```ts
process.exitCode = await runSourceCli(source, process.argv.slice(2), process.env,
  (env) => ({ token: requiredEnv(env, 'PLAYS_TOKEN') }),
  (env) => ({ export: requiredInput(env, source.manifest, 'export') }));
```

It opens the database, applies the base tables (or calls `schema(db)` instead, when the sixth argument gives one; it must create the base tables too), runs `prepare(db)` if given, runs the sync and prints its result as JSON. By default it records the run in `sync_runs` (`running`, then `ok` with the gaps or `error` with the message; `account` is the result's account when it lists exactly one) and upserts each account the result lists, with the manifest id as `provider`. `{ recordRuns: false }` turns both off. A process killed mid-sync leaves its run at `running`.

It exits 2 for a usage, credential or option error, before the database opens, and 1 for any failure after.

## Inputs

A source that reads local files lists them in the manifest's `inputs`, each with the environment variable that names it and whether it is a `file` or a `directory`. `requiredInput(env, manifest, name)` returns the path, or throws naming the variable when it is unset, the path doesn't exist or is the wrong kind. An input has no default path.

## Base tables

`applyBaseSchema(db)` creates `meta`, `accounts (id, provider, display_name)`, `sync_runs` and `cursors` if they don't exist, and records `sqlite_source_schema_version` in `meta`. A source that needs more tables creates them itself.

## Cursors

A source whose data only grows (a play history, a message log) reads what is new since its last sync instead of listing everything. It keeps its place in `cursors`, one value per source, account and key: a timestamp, a row id or a page token. Write the new rows and the cursor inside one `db.transaction`, and make the row writes insert-or-replace on the source's own key, so a sync that fails leaves the cursor where it was and the next one reads the same range again.

```ts
const since = readCursor(db, { source: 'plays', account, key: 'history' });
const plays = await readPlaysSince(since);
db.transaction(() => {
  for (const p of plays) insertPlay.run(p);
  if (plays.length) writeCursor(db, { source: 'plays', account, key: 'history', value: plays.at(-1)!.playedAt }, now());
})();
```

## Exports

- `applyBaseSchema(db)`: creates the base tables.
- `upsertAccount(db, { id, provider, displayName })`: inserts an account, or updates its display name.
- `readCursor(db, { source, account, key })`, `writeCursor(db, { source, account, key, value }, now)`: a source's place in data that only grows. `readCursor` returns null before the first write.
- `writeRawObjects(db, table, account, objects, now, keep?)`: replaces one account's raw objects in the source's table, creating it if needed. Rows whose remote id matches a `keep` entry stay: an entry ending in `:` matches every remote id it starts, any other entry matches one remote id exactly.
- `fetchJson`, `fetchPages`, `ProviderError`: provider API requests with a bearer token, with paging. A `ProviderError` message never contains the token or the request.
- `fetchLinkPages`: paging by the `Link` header. A next link marked `results="false"` ends it, and a next link on another host is refused so the token stays with the first. `fetchLinkPagesUpTo` stops at a page limit and says whether more exist.
- `tokenFingerprint(provider, token)`: the account id for a token the provider gives no id for, `<provider>:` plus 12 hex characters of its SHA-256.
- `runSourceCli(source, argv, env, toCredentials, toOptions?, cli?)`, `requiredEnv(env, name)`, `requiredInput(env, manifest, name)`: the CLI and its arguments.
- Types: `DataSource`, `CliOptions`, `DataSourceManifest`, `SyncArgs`, `SyncResult`, `SourceAccount`, `Gap`.

`@boundarylabs/sqlite-source/testing` exports `fakeApi(routes)`, a fake `fetch` keyed by path and query whose routes can set a status and headers.
