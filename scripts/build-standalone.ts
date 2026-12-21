/**
 * Bundles each service cost collector into one JavaScript file that needs only Node and
 * `better-sqlite3`, for a server with neither this repository nor npm access to
 * `@boundarylabs/sqlite-source`. Writes them to `dist/standalone/` with their manifests and a
 * `BUILD.json` holding the source commits and each file's SHA-256.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

export const COLLECTORS = ['openrouter', 'twilio', 'vapi', 'hunter', 'unipile'];

/** The files run on Node 22.0, but better-sqlite3 13.2.0's prebuilt binary crashes before 22.14. */
const NODE = '>=22.14';

const ROOT = join(import.meta.dirname, '..');
const SOURCE_LINK = 'packages/service-cost-tables/node_modules/@boundarylabs/sqlite-source';

/** The last commit of the repository holding `dir`. Throws when anything under `dir` isn't committed. */
export function cleanCommit(dir: string): string {
  const git = (...args: string[]) => execFileSync('git', ['--no-optional-locks', '-C', dir, ...args], { encoding: 'utf8' }).trim();
  if (git('status', '--porcelain', '--untracked-files=all', '--', '.')) throw new Error(`Commit the changes in ${dir} first. A build must match a commit.`);
  return git('rev-parse', 'HEAD');
}

/** Bundles every collector into `outDir`, replacing it. Returns each file's SHA-256 by name. */
export function bundle(outDir: string): Record<string, string> {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const files: Record<string, string> = {};
  const add = (name: string) => {
    files[name] = createHash('sha256').update(readFileSync(join(outDir, name))).digest('hex');
  };
  // Bun labels each module with its path from here, which differs between checkouts.
  const linked = relative(ROOT, realpathSync(join(ROOT, SOURCE_LINK)));
  for (const id of COLLECTORS) {
    const name = `${id}-to-sqlite.mjs`;
    const code = execFileSync('bun', [
      'build', `packages/${id}-to-sqlite/src/cli.ts`, '--target=node', '--format=esm', '--conditions=boundarylabs-source', '--external=better-sqlite3',
    ], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).replaceAll(`// ${linked}/`, '// @boundarylabs/sqlite-source/');
    writeFileSync(join(outDir, name), code);
    chmodSync(join(outDir, name), 0o755);
    add(name);
    copyFileSync(join(ROOT, `packages/${id}-to-sqlite/datasource.json`), join(outDir, `${id}.datasource.json`));
    add(`${id}.datasource.json`);
  }
  return files;
}

function build(): string {
  const commit = cleanCommit(ROOT);
  const sqliteSourceCommit = cleanCommit(realpathSync(join(ROOT, SOURCE_LINK)));
  const outDir = join(ROOT, 'dist/standalone');
  const files = bundle(outDir);
  const { version } = JSON.parse(readFileSync(join(ROOT, 'node_modules/better-sqlite3/package.json'), 'utf8')) as { version: string };
  const info = { commit, sqliteSourceCommit, node: NODE, betterSqlite3: version, files };
  writeFileSync(join(outDir, 'BUILD.json'), `${JSON.stringify(info, null, 2)}\n`);
  return outDir;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    process.stdout.write(`${build()}\n`);
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exitCode = 1;
  }
}
