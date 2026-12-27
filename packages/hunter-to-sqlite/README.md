# @boundarylabs/hunter-to-sqlite

Reads a Hunter account's plan and credits into the tables of [`@boundarylabs/service-cost-tables`](https://github.com/BoundaryApp/boundary-collectors/blob/main/packages/service-cost-tables/README.md).

```bash
npm install @boundarylabs/hunter-to-sqlite
```

```bash
env HUNTER_API_KEY=… npx hunter-to-sqlite sync costs.db
```

`HUNTER_API_KEY` is sent only to `api.hunter.io`, in a header. Hunter documents no read-only key. The account is always `hunter:account`: a new key for the same account continues its history, and another account needs another database file.

## What a sync does

It makes one request, [`GET /v2/account`](https://hunter.io/api-documentation/v2), which costs no credits, and writes:

- `service_allowances`: `credits`, with the plan's name, credits used and available, and the reset date. An account with separate quotas gets `searches` and `verifications` instead. Credits can be fractions, since a verification costs half of one.
- `service_costs`: the part `plan`, `estimated`, from the price table below.

| Plan | A month |
| --- | --- |
| Free | $0 |
| Starter | $49 |
| Growth | $149 |
| Scale | $299 |

The prices are from [hunter.io/pricing](https://hunter.io/pricing) on 2026-12-21, billed monthly. Any other plan, Enterprise included, gets no amount and a gap. A month keeps its dearest plan, so a downgrade shows from the next month. The first sync of a later month marks a past month as covered to its last day; a change of plan after its last sync isn't seen.

## Privacy

The answer has the holder's name, email and team id. None of it is stored, and this source has no raw table for that reason.

## Checked against the docs, 2026-12-21

The path, header and fields are as documented.

Not confirmed:

- Whether a plan is billed yearly. The answer doesn't say, and yearly billing is cheaper: $34, $104 and $209 a month.
- That `plan_name` for each plan is the name on the pricing page. The docs show only `Growth`.
- How soon used credits show.
