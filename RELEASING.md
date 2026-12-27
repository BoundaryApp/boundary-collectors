# Releasing

One tag, `vX.Y.Z`, covers every package. The packages stay `"private": true` and are not published to npm.

1. On a branch, set `version` to `X.Y.Z` in every `packages/*/package.json`, then run `bun install` to update `bun.lock`. Add a `## vX.Y.Z` section at the top of `CHANGELOG.md`. A test fails when a package's version differs from the newest section. The section is also the text of the GitHub release, so its links are absolute and name the new tag.
2. Name every change to a table, command or environment variable that a user has to act on. Say what is not confirmed or not tested.
3. Merge the branch, push `main` and wait for the check to pass on that commit.
4. Tag that commit and push the tag. A published tag is never moved: fix a mistake in a new version.

   ```bash
   git tag -a vX.Y.Z -m vX.Y.Z
   ```

   ```bash
   git push origin vX.Y.Z
   ```

5. With the tag checked out and nothing uncommitted, build the single files. `commit` in `dist/standalone/BUILD.json` must be the tagged commit.

   ```bash
   bun install --frozen-lockfile
   ```

   ```bash
   bun run build:standalone
   ```

6. Save the new changelog section, without its heading, as `dist/notes.md`, then create the release:

   ```bash
   gh release create vX.Y.Z --verify-tag --title vX.Y.Z --notes-file dist/notes.md dist/standalone/* LICENSE
   ```

7. Download the attached files into an empty folder, compare them with the checksums in `BUILD.json`, install `better-sqlite3` and run one without its key. It should exit 2 and name the missing variable.
