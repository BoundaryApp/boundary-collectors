# boundary-collectors

Collectors for personal data, built on [`@boundarylabs/sqlite-source`](/path/to/infra-dashboard/packages/source/README.md). The packages under `packages/` are of three kinds:

- Sources, `<id>-to-sqlite`: each has a `datasource.json` manifest, a CLI (`<id>-to-sqlite sync <file.db>`) built on `runSourceCli`, and a README that documents its tables.
- Libraries such as `finance-tables` and `service-cost-tables`: shared tables and helpers that sources write and writers read. No manifest, no CLI.
- Writers, `<domain>-to-<target>` such as `finance-to-beancount`: read tables that sources filled and write them somewhere else. A CLI, no manifest.

`@boundarylabs/sqlite-source` is not on npm yet. Each package that uses it depends on `link:@boundarylabs/sqlite-source`, which Bun resolves to the copy registered with `bun link`. Register it once per machine, before the first `bun install` here:

```bash
cd /path/to/infra-dashboard/packages/source; and bun link
```

A path in `link:` would not work: Bun writes it into `bun.lock` relative to the checkout, so it breaks in a worktree at another depth. `tsconfig.json` and `vitest.config.ts` resolve its `boundarylabs-source` export condition, so type checks and tests read its TypeScript without a build. Until it is published and built, run a CLI from source:

```bash
env EXAMPLE_EXPORT=packages/example-to-sqlite/synthetic-data/entries.json node --conditions=boundarylabs-source packages/example-to-sqlite/src/cli.ts sync example.db
```

`bun run check` runs the type check, `check:peers` (every bare import in a package's source must be one of its peer dependencies) and the tests.

## Privacy rules

These bind every source in this repository.

- Every file or directory a source reads comes from an input in its manifest's `inputs`, named by an environment variable and read with `requiredInput`. No input has a default path, and no code points at a real data store by default.
- Tests and fixtures use generated data under a `synthetic-*/` folder, with made-up names, `example.com` addresses and phone numbers from the fictional ranges (+1 555-01xx). No fixture is made from real data, anonymised or not.
- Sources that read mail, messages, contacts or call history follow the owner's mail and messages rules in full: they only read, have no send path, and are developed against synthetic data only. Runs against real data are the owner's to start; development never touches real stores.

## Adding a package

For a source, copy `packages/example-to-sqlite`, rename the package, the manifest `id` and its tables, and replace the synthetic data. `example-to-sqlite` shows an input, a cursor over append-only data and a source-owned table. A source for an existing domain, such as another bank, writes that domain's shared tables (`fin_*` from `finance-tables`) rather than its own, and keeps raw provider objects in a table of its own. A source whose provider's objects identify people for no purpose of the source's, such as `hunter-to-sqlite` and `unipile-to-sqlite`, stores only the counts and amounts it needs and says so in its README.

A library or writer follows the same layout (`package.json` with the `boundarylabs-source` export condition, `tsconfig.build.json`, `src/`, `src/__tests__/`, README, LICENSE) without a `datasource.json`. A writer's output paths and server URLs come from environment variables with no default, as a source's inputs do.

## Finance

- `finance-tables`: the shared `fin_*` tables (accounts, categories, transactions, recurring items, balances) and their rules. Any banking or budgeting source fills them, and several sources can share one `finance.db`.
- `lunchmoney-to-sqlite`: a source that reads Lunch Money into the `fin_*` tables, keeping every version of every object Lunch Money returned in `lunchmoney_raw`.
- `finance-to-beancount`: a writer that exports the `fin_*` tables to a Beancount ledger.
- `finance-to-actual`: a writer that adds the `fin_*` tables' history to an Actual Budget budget without duplicates, before a cutoff per account, keeping starting balances.

Writers read only the `fin_*` tables, so they work for any source. The order is a source first, then any writer:

```bash
env LUNCHMONEY_TOKEN=… node --conditions=boundarylabs-source packages/lunchmoney-to-sqlite/src/cli.ts sync finance.db
env FINANCE_BEANCOUNT_DIR=… node --conditions=boundarylabs-source packages/finance-to-beancount/src/cli.ts export finance.db
env ACTUAL_SERVER_URL=… ACTUAL_PASSWORD=… ACTUAL_BUDGET_ID=… ACTUAL_DATA_DIR=… node --conditions=boundarylabs-source packages/finance-to-actual/src/cli.ts sync finance.db
```

## Service costs

What outside services cost, read by five sources into the shared tables of [`service-cost-tables`](packages/service-cost-tables/README.md): `service_costs`, `service_allowances` and `service_counts`. All five can fill one database file, run one after another.

| Source | What it reads |
| --- | --- |
| [`openrouter-to-sqlite`](packages/openrouter-to-sqlite/README.md) | One key's spending by month |
| [`twilio-to-sqlite`](packages/twilio-to-sqlite/README.md) | Usage prices by month and category |
| [`vapi-to-sqlite`](packages/vapi-to-sqlite/README.md) | The cost of calls |
| [`hunter-to-sqlite`](packages/hunter-to-sqlite/README.md) | The plan and its credits |
| [`unipile-to-sqlite`](packages/unipile-to-sqlite/README.md) | The number of connected accounts |

### Building them as single files

```bash
bun run build:standalone
```

This writes to `dist/standalone/`, which is gitignored, for a server that has neither this repository nor npm access to `@boundarylabs/sqlite-source`:

- `<id>-to-sqlite.mjs` for each of the five, executable, for Node 22.14 or later: the prebuilt binary of `better-sqlite3` 13.2.0 crashes on 22.8 and 22.12 when it opens a database. Its only import besides Node's own modules is `better-sqlite3`, which Node looks for in a `node_modules` folder beside the file or above it.
- `<id>.datasource.json`, its manifest.
- `BUILD.json`: `commit` (this repository), `sqliteSourceCommit` (the repository `sqlite-source` is linked from), `node` (the versions it runs on), `betterSqlite3` (the version the tests ran with) and `files`, the SHA-256 of each file above.

It refuses to build while this repository or the linked `sqlite-source` package has uncommitted changes.
