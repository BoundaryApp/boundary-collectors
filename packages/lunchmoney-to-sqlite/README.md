# @boundarylabs/lunchmoney-to-sqlite

Reads a Lunch Money budget into the shared finance tables of `@boundarylabs/finance-tables`, keeping every version of every object Lunch Money returned.

```bash
npm install @boundarylabs/lunchmoney-to-sqlite
```

```bash
env LUNCHMONEY_TOKEN=… npx lunchmoney-to-sqlite sync finance.db
```

## Credentials and options

- `LUNCHMONEY_TOKEN` (required): a Lunch Money API token, from Settings → Developers. It is sent only to `dev.lunchmoney.app` and never written to the database or to errors.
- `LUNCHMONEY_SINCE`: the earliest month to fetch, `YYYY-MM`. Default `2000-01`.
- `LUNCHMONEY_FULL=1`: refetch every month from `LUNCHMONEY_SINCE`, not only the recent window.

The account is `lunchmoney:<user id>`.

## What a sync does

It fetches `/v1/me`, `/v1/assets`, `/v1/plaid_accounts`, `/v1/categories`, `/v1/tags` and `/v1/recurring_items`, then transactions one calendar month at a time with `debit_as_negative=true` and pending ones included, paging 1000 at a time.

The list leaves out split parents and the members of transaction groups, so the sync fetches each missing split parent by id and takes group members from their group's `children`. The group itself is kept only in `lunchmoney_raw`: as a row it would count its members twice.

The cursor (`lunchmoney`, account, `transactions`) holds the last month fetched completely. A later sync starts from the month holding the day 60 days before today (or before the end of the cursor month, if that is earlier), because Lunch Money adds and edits recent transactions late. Raw objects are written as soon as they are fetched; each month's rows, removals and the cursor are then written in one transaction. A month that fails to fetch is reported as a gap and the sync goes on with the next; the cursor does not move past it, so the next sync fetches it again. A single transaction or balance that cannot be converted (more decimals than its currency allows) is reported as a gap of its own and left out of the finance tables; its raw object is kept.

## Tables

Besides the base tables and the `fin_*` tables (see `@boundarylabs/finance-tables`):

- `lunchmoney_raw`: every version of every object Lunch Money returned, by kind (`me`, `asset`, `plaid_account`, `category`, `tag`, `recurring_item`, `transaction`). A row is appended only when the object changed.

How Lunch Money maps to the finance tables:

- Assets have `source_id` `asset:<id>` and Plaid accounts `plaid:<id>`. Transactions with neither go to the account `none`, named "No account". Asset types `credit`, `loan` and `other liability`, and Plaid types `credit` and `loan`, are liabilities, and their balances are negated. A Plaid account whose status is `inactive` or `closed` gets `closed_on` from its last balance update.
- Category groups are not rows; each category carries its group's name.
- `to_base` becomes `base_amount` in the user's primary currency, only for rows in another currency.
- A transaction is `pending` when Lunch Money marks it pending, `cleared` when its status is cleared, and `uncleared` otherwise.
- A transaction that a fully fetched month no longer returns gets `removed_at`, unless it belongs to a group or split parent that this sync did not fetch. A recurring item no longer returned gets it too. Recurring items whose granularity is not day, week, month or year are not stored as rows.
- Every field without a column is kept in `extra`.
