# @boundarylabs/example-to-sqlite

A template source. It reads a JSON export of entries into SQLite, reading only entries newer than its last sync.

```bash
env EXAMPLE_EXPORT=path/to/entries.json example-to-sqlite sync example.db
```

## Inputs

- `export` (`EXAMPLE_EXPORT`, file): a JSON object with `account`, `displayName` and `entries`, each entry `{ id, at, title }` with `at` an ISO 8601 timestamp. `synthetic-data/entries.json` is an example.

The source has no credentials.

## Tables

Besides the base tables from `@boundarylabs/sqlite-source`:

- `example_entries (account, id, at, title, synced_at)`, keyed on `(account, id)`. `synced_at` is when the sync that wrote the row ran.

The cursor (`source` `example`, key `entries`) holds the latest `at` written for the account. A sync writes entries with a later `at` and moves the cursor in one transaction, so an entry edited in the export after it was synced keeps its first value.
