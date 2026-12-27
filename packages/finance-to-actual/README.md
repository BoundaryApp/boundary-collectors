# @boundarylabs/finance-to-actual

Writes the shared finance tables (`@boundarylabs/finance-tables`) into an [Actual Budget](https://actualbudget.org/) budget, adding only what is not already there. It reads only the `fin_*` tables, so it works for any source that fills them. It has no manifest: it is a writer, not a source.

**Export the budget from Actual's settings before the first `sync`.** `undo-balance` restores a starting balance, but no command removes imported transactions, categories or schedules.

```bash
npm install @boundarylabs/finance-to-actual
```

```bash
mkdir -p "$HOME/.cache/finance-to-actual"
env ACTUAL_SERVER_URL=http://localhost:5006 ACTUAL_PASSWORD=… ACTUAL_BUDGET_ID=… ACTUAL_DATA_DIR="$HOME/.cache/finance-to-actual" \
  npx finance-to-actual sync finance.db
```

## Environment

None of these has a default.

- `ACTUAL_SERVER_URL`: the Actual sync server.
- `ACTUAL_PASSWORD`: the server password.
- `ACTUAL_BUDGET_ID`: the budget's sync id (Settings → Advanced → Sync ID).
- `ACTUAL_ENCRYPTION_PASSWORD` (optional): for an end-to-end encrypted budget.
- `ACTUAL_DATA_DIR`: an existing folder where the Actual API keeps its local copy of the budget.

Passwords are never written to the database, and are removed from any error message.

## Commands

`finance-to-actual <command> <file.db>`. Usage and settings errors exit 2 before connecting; failures exit 1.

- `map`: build or revise the account mapping (all accounts).
- `sync [--yes] [--dry-run] [--recurring]`: map any unmapped accounts, then show the plan and, once confirmed, write categories, transactions and starting-balance changes, and with `--recurring` schedules. `--dry-run` stops after the plan. With `--yes` nothing is asked, and an unmapped account stops the run.
- `recurring [--yes] [--dry-run]`: the schedule step alone.
- `undo-balance <account>`: restore the starting balance the tool changed in an Actual account (id or name), or delete the one it created.
- `status [run]`: the last 10 runs, or one run's events.

Every run is recorded in `actual_runs`, with its events (failures, warnings, starting-balance changes) in `actual_events`.

## The plan

Before writing, `sync` prints per Actual account how many transactions it would add and their date range, the cutoff, the starting-balance change, and warnings; then how many it skipped by reason (`imported`, `pending`, `removed`, `unmapped`, `cutoff`, `bad-split`), and errors such as a split whose children don't sum to the parent, which is not imported.

## Account mapping and cutoffs

Each finance account is shown with the Actual account whose name is most similar to its name plus institution (token-set Dice similarity, proposed at 0.7 or more). Accept it, pick another, create a new Actual account (off budget when the source excludes it from totals, closed when it is closed: right for old accounts bank sync never saw), or skip it. Accounts in another currency than the primary one are skipped unless you include them, in which case their base amounts are used and notes record the original amount.

A mapped account then gets a cutoff: only transactions dated before it are imported, because Actual's bank sync already has the account from that date. The proposal is the earliest transaction in the Actual account that this tool did not write and that is not the starting balance. The cutoff is a filter, not identity: raising it later imports what became eligible; lowering it leaves imported transactions in place, and the plan says how many now fall past it.

The mapping is stored per budget id. A rebuilt budget has a new id, so the mapping is proposed again, with the previous cutoff shown, and everything is imported again.

## Identity and dedupe

Each transaction gets `imported_id` `<source>:<source_id>` (a split uses its parent's). `sync` skips a transaction when that id is anywhere in the budget, deleted transactions included, or when `actual_imported` records it for this budget id. Either is enough, so a transaction you delete in Actual stays deleted.

Writes use the API's `addTransactions`, not `importTransactions`: the latter runs rules and reconciles against existing transactions by amount and date, which could merge history into bank-synced transactions. Each account's batch is sent to the server before it is recorded in `actual_imported`, and the run fails if the final push does. Income categories are created as income categories in Actual's income group; an expense group whose name the income group already has gets ` (expenses)` appended. Payees come from the source's payee, `imported_payee` from its original payee, notes get a `#tag` per tag, and a split becomes one transaction with subtransactions. Pending and removed rows are never imported. The tool never changes or deletes a transaction it did not create, apart from the starting balance below.

## Starting balances

Importing history before a bank-synced account's starting balance would change its balance, so `sync` moves the starting balance to compensate. It is computed from Actual's state each run, so reruns, cutoff edits and interrupted runs converge:

- The first time the tool touches an account's starting balance (the transaction Actual flags as one) it records the original amount and date in `actual_balance_adjustments`; that record is never overwritten.
- Each `sync` sets the starting balance to the original minus the sum of everything it imported into the account that is not deleted, dated the earlier of the original date and the day before the first imported transaction.
- An account with no flagged starting balance, or more than one, gets one of the tool's own instead (`imported_id` `finance-to-actual:starting-balance:<account>`), for minus the sum imported, so the balance is unchanged.
- `undo-balance` restores the original or deletes the tool's own. Later syncs then leave that account's starting balance alone and say so in the plan.
- A cutoff later than the original starting-balance date is shown as a warning: transactions between them may be both imported and bank-synced.

After writing, each Actual balance is compared with the source's latest reported balance; differences are logged as warnings, not corrected.

## Recurring items

With `--recurring` (or the `recurring` command), each recurring item on a mapped account becomes an Actual schedule named `<payee> (<source> <id>)`, found by that name on later runs. It has the item's approximate amount, frequency and interval, starts at the next occurrence on or after today, keeps the end date, and does not post transactions itself. Items that ended, have no or an unmapped account, or have a frequency Actual can't express are listed and skipped.

## Tests

Unit tests run against an in-memory fake of the API (`@boundarylabs/finance-to-actual/testing`). The integration test runs against a real server when `FINANCE_ACTUAL_IT=1` and the `ACTUAL_*` variables point at a throwaway budget holding an empty account named "IT Checking":

```bash
docker run -d --rm -p 127.0.0.1:5106:5006 --name finance-actual-it actualbudget/actual-server:26.12.0
```

Set a throwaway password and create the budget and account at http://localhost:5106, then:

```bash
mkdir -p /tmp/actual-it
env FINANCE_ACTUAL_IT=1 ACTUAL_SERVER_URL=http://localhost:5106 ACTUAL_PASSWORD=… ACTUAL_BUDGET_ID=… ACTUAL_DATA_DIR=/tmp/actual-it bunx vitest run packages/finance-to-actual/src/__tests__/integration.test.ts
docker stop finance-actual-it
```
