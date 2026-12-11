# boundary-collectors

`*-to-sqlite` sources for personal data, each a package under `packages/<id>-to-sqlite` built on [`@boundarylabs/sqlite-source`](/path/to/infra-dashboard/packages/source/README.md). Each source has a `datasource.json` manifest, a CLI (`<id>-to-sqlite sync <file.db>`) built on `runSourceCli`, and a README that documents its tables.

`@boundarylabs/sqlite-source` is not on npm yet. Each source depends on it with a `link:` to `/path/to/infra-dashboard/packages/source`, and `tsconfig.json` and `vitest.config.ts` resolve its `boundarylabs-source` export condition, so type checks and tests read its TypeScript without a build. Until it is published and built, run a CLI from source:

```bash
env EXAMPLE_EXPORT=packages/example-to-sqlite/synthetic-data/entries.json node --conditions=boundarylabs-source packages/example-to-sqlite/src/cli.ts sync example.db
```

`bun run check` runs the type check, `check:peers` (every bare import in a package's source must be one of its peer dependencies) and the tests.

## Privacy rules

These bind every source in this repository.

- Every file or directory a source reads comes from an input in its manifest's `inputs`, named by an environment variable and read with `requiredInput`. No input has a default path, and no code points at a real data store by default.
- Tests and fixtures use generated data under a `synthetic-*/` folder, with made-up names, `example.com` addresses and phone numbers from the fictional ranges (+1 555-01xx). No fixture is made from real data, anonymised or not.
- Sources that read mail, messages, contacts or call history follow the owner's mail and messages rules in full: they only read, have no send path, and are developed against synthetic data only. Runs against real data are the owner's to start; development never touches real stores.

## Adding a source

Copy `packages/example-to-sqlite`, rename the package, the manifest `id` and its tables, and replace the synthetic data. `example-to-sqlite` shows an input, a cursor over append-only data and a source-owned table.
