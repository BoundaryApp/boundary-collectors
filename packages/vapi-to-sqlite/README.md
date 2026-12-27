# @boundarylabs/vapi-to-sqlite

Reads what a Vapi organization's calls cost into the tables of [`@boundarylabs/service-cost-tables`](https://github.com/BoundaryApp/boundary-collectors/blob/main/packages/service-cost-tables/README.md).

```bash
npm install @boundarylabs/vapi-to-sqlite
```

```bash
env VAPI_API_KEY=… npx vapi-to-sqlite sync costs.db
```

**`VAPI_API_KEY` is a private key, which can do anything in its organization.** Vapi documents no read-only private key. This source has one request, the query below, and sends the key only to `api.vapi.ai`.

The account is always `vapi:organization`, since the answer names no organization. A new key for the same organization continues its history. Use another database file for another organization.

## What a sync does

It makes one request, [`POST /analytics`](https://docs.vapi.ai/api-reference/analytics/get), asking the table `call` for daily sums of `cost` and `costBreakdown.transport` in the current month, in last month through the 5th, and in any of the last twelve months since the first reading that hasn't been read after it ended. It writes two parts to `service_costs`, both `billed`:

- `transport`: the phone line.
- `calls`: `cost` without `transport`.

They are always `partial`, with a gap: chats, plan fees and add-ons aren't in them, and Vapi has no billing endpoint.

## Tables

Besides `service_costs`, `vapi_days (account, day, cost, transport, read_at)` keeps each day's sums, and a month is the sum of its stored days. Vapi deletes raw call data after 14 days on its usage-only plan ([plans](https://docs.vapi.ai/billing/pricing-and-success-packages)). If analytics loses those calls too, a month's total would shrink as it went on. So a day that is no longer returned stays, and a day returned with a lower cost keeps its earlier figures. A sync more than 14 days after the last one adds a gap, since calls in between may be gone.

Only sums are stored: no call, number, transcript or assistant.

## Checked against the docs, 2026-12-21

The path, table, columns, `step`, `timeRange` and `alias` are as documented.

Not confirmed:

- The exact field that holds a row's day. The docs show `date` in an example but don't define it. An answer without it fails the sync rather than counting as zero.
- Whether analytics keeps the cost of calls whose data was deleted. If it doesn't, days more than 14 days before the first sync are missing.
- How soon a finished call appears.
- Whether `transport` is also on Twilio's bill for a number imported from Twilio. It is a part of its own so a reader can leave it out.
- That `cost` and `costBreakdown.transport` are in dollars, as the dashboard shows them. The answer carries no currency.
