# @boundarylabs/finance-tables

The finance tables every banking source fills and every finance writer reads. A library: it has no manifest and no CLI.

```bash
npm install @boundarylabs/finance-tables
```

```ts
import { applyFinanceSchema, upsertFinTransaction, toMinorUnits } from '@boundarylabs/finance-tables';
```

`applyFinanceSchema(db)` creates the base tables from `@boundarylabs/sqlite-source`, then the `fin_*` tables, and records `finance_schema_version` in `meta`. It is safe to call on every open.

## A contract for future sources

These tables are shared by every source that writes them, so a source must never need a new column. A field the columns don't cover goes in the row's `extra` JSON object. A change to the tables is a migration keyed on `finance_schema_version`.

Every row is keyed by `source` (the source's manifest id, such as `lunchmoney`) and `source_id` (the provider's id, as text). Several sources can share one database.

Amounts are integers in minor units with an ISO 4217 currency code: 12.34 USD is `1234`, 1500 JPY is `1500`. Negative means money leaving the account, for assets and liabilities alike, and balances use the same sign: a credit card owing 500.00 has balance `-50000`. Use `toMinorUnits(amount, currency)` and `fromMinorUnits(minor, currency)`; they work on strings and throw rather than round.

## Tables

`fin_accounts`: `source, source_id, account, name, institution, kind, subtype, currency, mask, opened_on, closed_on, excluded_from_totals, extra, first_seen_at, updated_at`. `account` is the `accounts.id` of the sync that wrote the row. `kind` is `asset` or `liability`. `institution`, `subtype`, `mask`, `opened_on` and `closed_on` may be null.

`fin_categories`: `source, source_id, name, group_name, is_income, archived, extra, first_seen_at, updated_at`. `group_name` is null for a category outside any group.

`fin_transactions`: `source, source_id, account_source_id, date, amount, currency, base_amount, base_currency, payee, original_payee, notes, category_source_id, status, parent_source_id, group_source_id, tags, extra, first_seen_at, updated_at, removed_at`.

- `account_source_id` is never null. A provider's transactions that have no account go under one synthetic account per source (for Lunch Money, `none`, named "No account"), which writers map or skip like any other.
- `base_amount` and `base_currency` hold the amount in the user's primary currency, and are null when the row is already in it.
- `category_source_id` null means uncategorized.
- `status` is `cleared`, `uncleared` or `pending`.
- `tags` is a JSON array of tag names.
- A split is a parent row plus child rows whose `parent_source_id` names it. The parent's amount is the total; the children's amounts sum to it.
- Members of a transaction group share `group_source_id`.
- A row is never deleted. When the provider stops returning it inside a window the source fetched completely, the source sets `removed_at` with `markRemoved`; an upsert of the same row clears it.

`fin_recurring`: `source, source_id, account_source_id, payee, amount, currency, category_source_id, frequency, interval, start_date, end_date, extra, first_seen_at, updated_at, removed_at`. `frequency` is `daily`, `weekly`, `monthly` or `yearly`, repeated every `interval` units. `account_source_id`, `category_source_id` and `end_date` may be null.

`fin_balances`: `source, account_source_id, as_of, balance, currency`, keyed on `(source, account_source_id, as_of)`: one row per account per sync that reports a balance, `as_of` being the sync's ISO timestamp. `latestBalances(db)` returns the newest per account.

## Helpers

`upsertFinAccount`, `upsertFinCategory`, `upsertFinTransaction` and `upsertFinRecurring` insert a row or update every column but `first_seen_at`. `updated_at` moves only when a column changed.

`readFinAccounts`, `readFinCategories`, `readFinTransactions` and `readFinRecurring` return rows in camelCase, removed ones included.

`writeRawVersions(db, table, account, objects, now)` keeps a source's raw provider objects in its own table (`seq, account, kind, remote_id, digest, body, fetched_at`). It appends an object only when the SHA-256 of its canonical JSON (keys sorted at every depth) differs from the latest stored version, and never deletes, so every version the provider returned stays.
