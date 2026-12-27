# @boundarylabs/service-cost-tables

The tables any source fills with what an outside service costs. A library: it has no manifest and no CLI.

```bash
npm install @boundarylabs/service-cost-tables
```

```ts
import { applyServiceCostSchema, replaceMonthCosts } from '@boundarylabs/service-cost-tables';
```

`applyServiceCostSchema(db)` creates the base tables from `@boundarylabs/sqlite-source`, then the three below, and records `service_cost_schema_version` in `meta`. It is safe to call on every open. Several sources share one database file.

`source` is the source's manifest id, `account` the `accounts.id` its sync reports, and `read_at` the ISO time of the sync that wrote the row. Months and days are UTC.

## service_costs

`source, account, month, part, currency, amount, money_source, partial, through, read_at`, keyed on `(source, account, month, part, currency)`.

- `month` is `YYYY-MM`.
- `part` is a line of the bill, such as `numbers`. The parts of a month add up to its total.
- `currency` is an ISO 4217 code. Amounts in different currencies are never added.
- `amount` is decimal text in whole units, with 2 to 10 decimal places: `1.15` is one dollar fifteen.
- `money_source` is `billed` (the vendor's own figure), `estimated` (worked out from a published price) or `fixed` (typed in).
- `partial` is 1 when the amount leaves something out. An unfinished month is not partial for that reason.
- `through` is the last day that was over when the vendor was read. It is null on the 1st, and never past the month's end. The amount can include some of the following day. For a price that holds a whole month, a past month is covered to its end once a later month is read; `read_at` still says when it was last seen.

A month without a figure has no row. A source writes a zero only when the vendor's answer says so.

## service_allowances

`source, account, name, plan, used, available, resets_on, read_at`, keyed on `(source, account, name)`. `available` is the whole allowance, not what is left. `plan` and `resets_on` may be null.

## service_counts

`source, account, day, name, value, read_at`, keyed on `(source, account, day, name)`. A second reading on the same day keeps the higher value.

## Writing a source

Read the vendor first, then write everything in one `db.transaction`, so a sync that fails changes no rows. The helpers open no transaction of their own.

- `replaceMonthCosts`, `closeMonthsBefore`, `replaceAllowances`, `recordPeakCount`, and the readers `readServiceCosts`, `monthState`, `peakCount`.
- `serviceAccount(db, key, displayName, month)`: a sync result's account with the month's cost so far, summed by currency and money source.
- `parseDecimal`, `addDecimals`, `subtractDecimals`, `multiplyDecimals`, `compareDecimals`: exact arithmetic on decimal text. `parseDecimal` returns null for anything that isn't a number.
- `utcMonth`, `utcDay`, `monthsBefore`, `firstDay`, `lastDay`, `lastFullDay`, `lateChargesPossible` (true through the 5th, while last month is still read again).
- `requestJson(fetch, vendor, { url, headers, body })`: one request with a 20-second limit. Its errors hold the vendor's name and the HTTP status only. It refuses redirects, so a key in a header can't reach another host.

`@boundarylabs/service-cost-tables/testing` exports `fakeVendor(answer)`, a fake `fetch` that records each request.
