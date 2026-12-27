# Changelog

One version covers every package in this repository.

## v0.0.2

The packages are on npm under [`@boundarylabs`](https://www.npmjs.com/org/boundarylabs), except the template `example-to-sqlite`. They are published from GitHub Actions with provenance. Install one in a folder and run its command there, as its README shows:

```bash
npm install @boundarylabs/openrouter-to-sqlite
```

```bash
env OPENROUTER_API_KEY=… npx openrouter-to-sqlite sync costs.db
```

Tables, commands and environment variables are the same as in v0.0.1. Version 0.0.0 of each package on npm is an empty placeholder.

The npm packages hold only the build. An app that sets the `boundarylabs-source` condition can't load them from npm: that condition is for [working from a clone](https://github.com/BoundaryApp/boundary-collectors/blob/v0.0.2/README.md#working-from-a-clone).

## v0.0.1

First release. The packages are not on npm: run them from a clone, or download the single files below. Table layouts, commands and environment variables may change in later releases.

### Sources

- [`lunchmoney-to-sqlite`](https://github.com/BoundaryApp/boundary-collectors/blob/v0.0.1/packages/lunchmoney-to-sqlite/README.md) reads Lunch Money's v1 API into the shared `fin_*` tables and keeps every version of every object it returned.
- [`openrouter-to-sqlite`](https://github.com/BoundaryApp/boundary-collectors/blob/v0.0.1/packages/openrouter-to-sqlite/README.md), [`twilio-to-sqlite`](https://github.com/BoundaryApp/boundary-collectors/blob/v0.0.1/packages/twilio-to-sqlite/README.md), [`vapi-to-sqlite`](https://github.com/BoundaryApp/boundary-collectors/blob/v0.0.1/packages/vapi-to-sqlite/README.md), [`hunter-to-sqlite`](https://github.com/BoundaryApp/boundary-collectors/blob/v0.0.1/packages/hunter-to-sqlite/README.md) and [`unipile-to-sqlite`](https://github.com/BoundaryApp/boundary-collectors/blob/v0.0.1/packages/unipile-to-sqlite/README.md) read what those services cost into shared tables.
- [`example-to-sqlite`](https://github.com/BoundaryApp/boundary-collectors/blob/v0.0.1/packages/example-to-sqlite/README.md) is a template for a new source.

### Writers

- [`finance-to-beancount`](https://github.com/BoundaryApp/boundary-collectors/blob/v0.0.1/packages/finance-to-beancount/README.md) exports the `fin_*` tables to a Beancount ledger.
- [`finance-to-actual`](https://github.com/BoundaryApp/boundary-collectors/blob/v0.0.1/packages/finance-to-actual/README.md) adds them to an Actual Budget budget without duplicates. It is built against `@actual-app/api` 26.12.0. Export your budget before the first `sync`: imported transactions can't be undone by a command.

### Libraries

[`sqlite-source`](https://github.com/BoundaryApp/boundary-collectors/blob/v0.0.1/packages/sqlite-source/README.md) is the contract every source follows. [`finance-tables`](https://github.com/BoundaryApp/boundary-collectors/blob/v0.0.1/packages/finance-tables/README.md) and [`service-cost-tables`](https://github.com/BoundaryApp/boundary-collectors/blob/v0.0.1/packages/service-cost-tables/README.md) define the shared tables.

### Single files

The five service cost collectors are attached to the GitHub release as `.mjs` files, with their manifests and a `BUILD.json` holding the source commit and SHA-256 checksums. They need Node 22.14 or later and `better-sqlite3`, installed in the same folder with `npm install better-sqlite3@13`.

### Known limits

- The service cost collectors were checked against each vendor's documentation on 2026-12-21. Their READMEs list the vendor behaviour that is not confirmed and what an estimate can miss.
- Lunch Money calls its v1 API legacy and recommends v2, which `lunchmoney-to-sqlite` doesn't support yet.
- Hunter, Unipile and Vapi document no read-only key. A Vapi private key can do anything in its organization, and a Unipile key can send messages from connected accounts.
- The automated check skips two tests: one needs an Actual Budget server, the other `bean-check`.
- Working from a clone needs Bun, and Node 24 or a 22 release from 22.18 on.
