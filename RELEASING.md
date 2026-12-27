# Releasing

One tag, `vX.Y.Z`, covers every package. Pushing it runs [`publish.yml`](.github/workflows/publish.yml), which publishes every package but the template `example-to-sqlite` to npm.

1. On a branch, set `version` to `X.Y.Z` in every `packages/*/package.json`, then run `bun install` to update `bun.lock`. Add a `## vX.Y.Z` section at the top of `CHANGELOG.md`. A test fails when a package's version differs from the newest section. The section is also the text of the GitHub release, so its links are absolute and name the new tag.
2. Name every change to a table, command or environment variable that a user has to act on. Say what is not confirmed or not tested.
3. Merge the branch, push `main` and wait for the check to pass on that commit.
4. If the release adds a package, give it [its first version on npm](#a-package-npm-doesnt-have) now. Then tag that commit and push the tag. A published tag is never moved: fix a mistake in a new version.

   ```bash
   git tag -a vX.Y.Z -m vX.Y.Z
   ```

   ```bash
   git push origin vX.Y.Z
   ```

5. Wait for the `publish` run to pass. It checks the tag against the packages' version, runs the check, installs the packed packages into an empty folder and publishes them, each after the ones it depends on. If it stops part way, run it again: it skips the versions npm already has.
6. With the tag checked out and nothing uncommitted, build the single files. `commit` in `dist/standalone/BUILD.json` must be the tagged commit.

   ```bash
   bun install --frozen-lockfile
   ```

   ```bash
   bun run build:standalone
   ```

7. Save the new changelog section, without its heading, as `dist/notes.md`, then create the release:

   ```bash
   gh release create vX.Y.Z --verify-tag --title vX.Y.Z --notes-file dist/notes.md dist/standalone/* LICENSE
   ```

8. Download the attached files into an empty folder, compare them with the checksums in `BUILD.json`, install `better-sqlite3` and run one without its key. It should exit 2 and name the missing variable.

## A package npm doesn't have

npm lets GitHub publish a package only after a trusted publisher is set on it, and only a package that exists can have one. So each package starts with an empty version 0.0.0, published by hand. You need to be an owner of the `boundarylabs` organization with two-factor authentication on, and npm 11.15 or later.

A trusted publisher expires if it publishes nothing within 2 days. Push `main` with everything the release needs first, and the tag right after these steps.

1. Sign in, then publish the empty version of each package npm doesn't have:

   ```bash
   npm login
   ```

   ```bash
   node scripts/npm-packages.ts placeholders
   ```

2. Let `publish.yml` publish them. When npm asks for the second factor in the browser, choose to skip it for the next 5 minutes. Packages that already have a trusted publisher are reported as failed and stay as they are.

   ```bash
   node scripts/npm-packages.ts trust
   ```

3. After the release is on npm, open each new package's settings on npmjs.com and choose **Require two-factor authentication and disallow tokens** under **Publishing access**.
