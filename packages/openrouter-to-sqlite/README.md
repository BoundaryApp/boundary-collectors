# @boundarylabs/openrouter-to-sqlite

Reads what one OpenRouter key has spent each month into the tables of [`@boundarylabs/service-cost-tables`](https://github.com/BoundaryApp/boundary-collectors/blob/main/packages/service-cost-tables/README.md).

```bash
npm install @boundarylabs/openrouter-to-sqlite
```

```bash
env OPENROUTER_API_KEY=… npx openrouter-to-sqlite sync costs.db
```

`OPENROUTER_API_KEY` is an ordinary inference key. It is sent only to `openrouter.ai`. The account is `openrouter:` plus 12 hex characters of the key's SHA-256, because the figures belong to the key: a new key starts an account of its own.

## What a sync does

It makes one request, [`GET /api/v1/key`](https://openrouter.ai/docs/api/api-reference/api-keys/get-current-api-key.md), and writes two parts for the current month to `service_costs`:

- `usage`, `billed`: `usage_monthly`, in dollars of credit.
- `fee`, `estimated`: 5.5% of `usage`, for the fee OpenRouter adds when credits are bought.

`usage` (all time) minus `usage_monthly` is the total when the month began. The sync keeps it in `cursors` under `month_start:<month>`. The next month's first sync subtracts one month's starting total from the next and gets the finished month exactly, spending after the last sync included. It works this out again through the 5th. If the result is lower than the month's last reading, the reading stays, a gap says so, and the next sync tries again.

If no sync ran in a whole month, that month gets no row, the one before stops at its last reading, and a gap says so.

Nothing else from the answer is stored. It also has part of the key and the id of the person who made it.

## Checked against the docs, 2026-12-21

- `usage` and `usage_monthly` are documented as this key's credit usage in US dollars, all time and for the current UTC month.
- The fee is from the [FAQ](https://openrouter.ai/docs/faq): 5.5% and at least $0.80 on card purchases with pay-as-you-go, 5% with crypto. The estimate ignores the minimum, so many small purchases cost more than it says.

Not confirmed, because the docs don't say:

- How long usage takes to appear in these figures.
- Whether `usage` and `usage_monthly` are always updated together. The exact close depends on it.
- Spending on your own provider keys (`byok_usage`) is separate from credits and isn't read. OpenRouter charges a fee on it above a free allowance.
