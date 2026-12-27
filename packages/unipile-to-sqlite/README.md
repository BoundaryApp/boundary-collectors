# @boundarylabs/unipile-to-sqlite

Counts a Unipile organization's connected accounts, and estimates their price, into the tables of [`@boundarylabs/service-cost-tables`](https://github.com/BoundaryApp/boundary-collectors/blob/main/packages/service-cost-tables/README.md).

```bash
npm install @boundarylabs/unipile-to-sqlite
```

```bash
env UNIPILE_API_KEY=… UNIPILE_API_URL=https://api.unipile.com npx unipile-to-sqlite sync costs.db
```

- **`UNIPILE_API_KEY` can act on the connected accounts**, sending messages included. Unipile documents no read-only key. This source has one request, the list below, and sends the key only to the address given.
- `UNIPILE_API_URL` is that address, `https` only, with or without `/v2` at the end. It has no default.

The account is always `unipile:organization`: a new key for the same organization continues its history, and another organization needs another database file.

## What a sync does

It reads every page of [`GET /v2/accounts/`](https://developer.unipile.com/v2.0/reference/listaccounts.md) and counts the accounts, whatever their status, because Unipile bills them all. It writes:

- `service_counts`: today's count, as `accounts`. A second sync the same day keeps the higher count.
- `service_costs`: the part `accounts`, `estimated`, from the month's highest count. The first sync of a later month marks a past month as covered to its last day, with the price from the counts it has.

| Accounts | A month |
| --- | --- |
| Up to 10 | $55 |
| 11 to 50 | $5.50 each |
| 51 to 200 | $5.00 each |
| 201 to 1,000 | $4.50 each |
| 1,001 to 5,000 | $4.00 each |
| More | $3.50 each |

The prices are from [unipile.com/pricing-api](https://www.unipile.com/pricing-api/) on 2026-12-21. The price of the tier reached applies to every account, as the page's own example of 60 accounts does.

## Privacy

The answer names people's social and email accounts. Only their number is stored, and this source has no raw table for that reason.

## Checked against the docs, 2026-12-21

The path, the `X-API-KEY` header, and paging with `offset` and `has_more` are as documented. [Billing](https://developer.unipile.com/v2.0/docs/billing.md) follows the highest number connected at any moment.

What the estimate can miss:

- Accounts connected and removed between two daily syncs.
- Accounts the key can't see. The list covers the key's own application, and the bill covers the whole organization.
- The billing period is 30 days, not a calendar month.
- The $55 minimum is on the pricing page only. The billing doc gives none.
- A free trial costs nothing, and the answer doesn't say whether the organization is on one.
