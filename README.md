# boundary-collectors

Collectors for personal data, built on [`@boundarylabs/sqlite-source`](packages/sqlite-source/README.md). The packages under `packages/` are of three kinds:

- Sources, `<id>-to-sqlite`: each has a `datasource.json` manifest, a CLI (`<id>-to-sqlite sync <file.db>`) built on `runSourceCli`, and a README that documents its tables.
- Libraries: `sqlite-source`, the contract and helpers every source shares, and `finance-tables` and `service-cost-tables`, shared tables that sources write and writers read. No manifest, no CLI.
- Writers, `<domain>-to-<target>` such as `finance-to-beancount`: read tables that sources filled and write them somewhere else. A CLI, no manifest.

## Install

The packages are on npm, except the template `example-to-sqlite`. They need Node 22.14 or later. Install one in a folder and run its command there:

```bash
npm install @boundarylabs/openrouter-to-sqlite
```

```bash
env OPENROUTER_API_KEY=… npx openrouter-to-sqlite sync costs.db
```

[`CHANGELOG.md`](CHANGELOG.md) lists what each release changed. The service cost collectors also come as [single files](#building-them-as-single-files).

## Working from a clone

You need [Bun](https://bun.sh), and Node 24 or a 22 release from 22.18 on. Older 22 releases can't run the TypeScript files these commands start without a flag.

```bash
git clone https://github.com/BoundaryApp/boundary-collectors.git
```

```bash
cd boundary-collectors
```

```bash
bun install
```

```bash
bun run check
```

This syncs the example source's synthetic data into `example.db`:

```bash
env EXAMPLE_EXPORT=packages/example-to-sqlite/synthetic-data/entries.json node --conditions=boundarylabs-source packages/example-to-sqlite/src/cli.ts sync example.db
```

`--conditions=boundarylabs-source` makes Node read each package's TypeScript instead of its build. `tsconfig.json` and `vitest.config.ts` set the same condition, so type checks and tests need no build either. Where a package's README runs `npx <package> …`, run `node --conditions=boundarylabs-source packages/<package>/src/cli.ts …`. The npm packages hold only the build, so an app that sets this condition can't load them from npm.

`bun run check` runs the type check, `check:peers` (every bare import in a package's source, except of another `@boundarylabs` package, must be one of its peer dependencies) and the tests.

## Privacy rules

These bind every source in this repository.

- Every file or directory a source reads comes from an input in its manifest's `inputs`, named by an environment variable and read with `requiredInput`. No input has a default path, and no code points at a real data store by default.
- Tests and fixtures use generated data under a `synthetic-*/` folder, with made-up names, `example.com` addresses and phone numbers from the fictional ranges (+1 555-01xx). No fixture is made from real data, anonymised or not.
- Sources that read mail, messages, contacts or call history only read, have no send path, and are developed against synthetic data only. Development never touches real stores.

## Adding a package

For a source, copy `packages/example-to-sqlite`, rename the package, the manifest `id` and its tables, and replace the synthetic data. `example-to-sqlite` shows an input, a cursor over append-only data and a source-owned table. A source for an existing domain, such as another bank, writes that domain's shared tables (`fin_*` from `finance-tables`) rather than its own, and keeps raw provider objects in a table of its own. A source whose provider's objects identify people for no purpose of the source's, such as `hunter-to-sqlite` and `unipile-to-sqlite`, stores only the counts and amounts it needs and says so in its README.

A new package other than a template also needs the `repository` and `publishConfig` of the others in its `package.json`, no `private`, and [its first version on npm](RELEASING.md#a-package-npm-doesnt-have).

A library or writer follows the same layout (`package.json` with the `boundarylabs-source` export condition, `tsconfig.build.json`, `src/`, `src/__tests__/`, README, LICENSE) without a `datasource.json`. A writer's output paths and server URLs come from environment variables with no default, as a source's inputs do.

## Finance

- `finance-tables`: the shared `fin_*` tables (accounts, categories, transactions, recurring items, balances) and their rules. Any banking or budgeting source fills them, and several sources can share one `finance.db`.
- `lunchmoney-to-sqlite`: a source that reads Lunch Money into the `fin_*` tables, keeping every version of every object Lunch Money returned in `lunchmoney_raw`.
- `finance-to-beancount`: a writer that exports the `fin_*` tables to a Beancount ledger.
- `finance-to-actual`: a writer that adds the `fin_*` tables' history to an Actual Budget budget without duplicates, before a cutoff per account, keeping starting balances.

Writers read only the `fin_*` tables, so they work for any source. The order is a source first, then any writer:

```bash
env LUNCHMONEY_TOKEN=… npx lunchmoney-to-sqlite sync finance.db
env FINANCE_BEANCOUNT_DIR=… npx finance-to-beancount export finance.db
env ACTUAL_SERVER_URL=… ACTUAL_PASSWORD=… ACTUAL_BUDGET_ID=… ACTUAL_DATA_DIR=… npx finance-to-actual sync finance.db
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

This writes to `dist/standalone/`, which is gitignored, for a server that has neither this repository nor its packages:

- `<id>-to-sqlite.mjs` for each of the five, executable, for Node 22.14 or later: the prebuilt binary of `better-sqlite3` 13.2.0 crashes on 22.8 and 22.12 when it opens a database. Its only import besides Node's own modules is `better-sqlite3`, which Node looks for in a `node_modules` folder beside the file or above it.
- `<id>.datasource.json`, its manifest.
- `BUILD.json`: `commit` (this repository), `node` (the versions it runs on), `betterSqlite3` (the version the tests ran with) and `files`, the SHA-256 of each file above.

It refuses to build while this repository has uncommitted changes.

Each [release](https://github.com/BoundaryApp/boundary-collectors/releases) has these files attached. To run one, install `better-sqlite3` in the folder that holds it:

```bash
npm install better-sqlite3@13
```

```bash
env OPENROUTER_API_KEY=… node openrouter-to-sqlite.mjs sync costs.db
```

## License

[MIT](LICENSE). This project is not affiliated with Lunch Money, Actual Budget, Beancount, OpenRouter, Twilio, Vapi, Hunter or Unipile.
