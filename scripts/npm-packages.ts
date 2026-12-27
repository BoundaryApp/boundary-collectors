/**
 * Packs and publishes the public packages under `packages/`, each after the ones it depends on.
 *
 * - `pack` writes a tarball of each to `dist/npm/`, with `workspace:*` replaced by real versions.
 * - `check` installs those tarballs into an empty folder, starts every CLI and loads every export.
 * - `publish` publishes those tarballs, skipping versions npm already has.
 * - `placeholders` publishes version 0.0.0 of each package npm doesn't have, because a trusted
 *   publisher can only be added to a package that exists.
 * - `trust` lets publish.yml publish every package. npm drops a trusted publisher that publishes
 *   nothing within 2 days.
 *
 * Arguments after `publish`, `placeholders` or `trust` go to npm, such as `--dry-run`.
 */
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const ROOT = join(import.meta.dirname, '..');
const OUT = join(ROOT, 'dist/npm');
const REPOSITORY = 'BoundaryApp/boundary-collectors';
const WORKFLOW = 'publish.yml';

export interface Manifest {
  name: string;
  version: string;
  private?: boolean;
  description?: string;
  license?: string;
  repository?: object;
  bin?: Record<string, string>;
  exports?: Record<string, unknown>;
  dependencies?: Record<string, string>;
}

export interface Package {
  dir: string;
  manifest: Manifest;
}

/** The public packages, each after the ones it depends on. Throws when one depends on a private package. */
export function publicPackages(root: string): Package[] {
  const all = new Map<string, Package>();
  for (const name of readdirSync(join(root, 'packages')).sort()) {
    const dir = join(root, 'packages', name);
    if (!existsSync(join(dir, 'package.json'))) continue;
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Manifest;
    all.set(manifest.name, { dir, manifest });
  }
  const ordered = new Set<Package>();
  const visit = (pkg: Package, path: string[]) => {
    const { name, dependencies } = pkg.manifest;
    if (path.includes(name)) throw new Error(`Packages depend on each other: ${[...path, name].join(' > ')}`);
    for (const dependency of Object.keys(dependencies ?? {})) {
      const found = all.get(dependency);
      if (found?.manifest.private) throw new Error(`${name} depends on ${dependency}, which is private.`);
      if (found) visit(found, [...path, name]);
    }
    ordered.add(pkg);
  };
  for (const pkg of all.values()) if (!pkg.manifest.private) visit(pkg, []);
  return [...ordered];
}

/** Throws unless the packed manifest depends on the exact versions packed beside it. */
export function checkPacked(packed: Manifest, versions: Map<string, string>): void {
  if (packed.version !== versions.get(packed.name)) throw new Error(`${packed.name} was packed as ${packed.version}.`);
  for (const [name, range] of Object.entries(packed.dependencies ?? {})) {
    const expected = versions.get(name);
    if (range.startsWith('workspace:') || (expected !== undefined && range !== expected)) {
      throw new Error(`${packed.name} was packed with ${name} ${range}, not ${expected}. Run bun install to update bun.lock.`);
    }
  }
}

/** Whether npm has the version, or any version when none is given. An answer but 200 or 404 throws, since it says neither. */
export async function onNpm(name: string, version?: string, get: (url: string) => Promise<{ status: number }> = fetch): Promise<boolean> {
  const { status } = await get(`https://registry.npmjs.org/${name.replace('/', '%2f')}${version ? `/${version}` : ''}`);
  if (status === 200) return true;
  if (status === 404) return false;
  throw new Error(`npm answered ${status} when asked for ${name}${version ? `@${version}` : ''}.`);
}

/** The manifest of a package's 0.0.0 placeholder. */
export function placeholder({ name, description, license, repository }: Manifest): object {
  return { name, version: '0.0.0', description, license, repository, publishConfig: { access: 'public' } };
}

const tarball = ({ manifest }: Package) => join(OUT, `${manifest.name.replace('@', '').replace('/', '-')}-${manifest.version}.tgz`);

const run = promisify(execFile);

const npm = (args: string[], cwd = ROOT) => execFileSync('npm', args, { cwd, stdio: 'inherit' });

const say = (line: string) => process.stdout.write(`${line}\n`);

async function pack(packages: Package[]): Promise<void> {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const versions = new Map(packages.map(({ manifest }) => [manifest.name, manifest.version]));
  // Packing builds each package from TypeScript source alone, so the order doesn't matter. Four at a time.
  const waiting = [...packages];
  const worker = async () => {
    // npm pack would leave workspace:* in the dependencies.
    for (let pkg = waiting.shift(); pkg; pkg = waiting.shift()) {
      const { name } = pkg.manifest;
      await run('bun', ['pm', 'pack', '--quiet', '--destination', OUT], { cwd: pkg.dir }).catch(({ stdout, stderr }: { stdout?: string; stderr?: string }) => {
        // The compiler writes its errors to stdout.
        throw new Error(`${name} did not pack.\n${stdout}${stderr}`);
      });
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  for (const pkg of packages) {
    checkPacked(JSON.parse(execFileSync('tar', ['-xzOf', tarball(pkg), 'package/package.json'], { encoding: 'utf8' })) as Manifest, versions);
    say(tarball(pkg));
  }
}

function check(packages: Package[]): void {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'npm-packages-')));
  try {
    writeFileSync(join(dir, 'package.json'), '{ "private": true }');
    npm(['install', '--no-audit', '--no-fund', ...packages.map(tarball)], dir);
    for (const { manifest } of packages) {
      for (const bin of Object.keys(manifest.bin ?? {})) {
        const { status, stderr } = spawnSync(join(dir, 'node_modules/.bin', bin), [], { cwd: dir, encoding: 'utf8' });
        if (status !== 2 || !stderr.includes(`Usage: ${bin} `)) throw new Error(`${bin} without arguments exited ${status}: ${stderr}`);
      }
      for (const path of Object.keys(manifest.exports ?? {})) {
        const load = path.endsWith('.json') ? `import(${JSON.stringify(manifest.name + path.slice(1))}, { with: { type: 'json' } })` : `import(${JSON.stringify(manifest.name + path.slice(1))})`;
        execFileSync(process.execPath, ['--input-type=module', '-e', `await ${load}`], { cwd: dir, stdio: 'inherit' });
      }
      say(`${manifest.name}@${manifest.version} installs and loads`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function publish(packages: Package[], args: string[]): Promise<void> {
  for (const pkg of packages) {
    const { name, version } = pkg.manifest;
    if (await onNpm(name, version)) say(`${name}@${version} is already on npm.`);
    else npm(['publish', tarball(pkg), ...args]);
  }
}

async function placeholders(packages: Package[], args: string[]): Promise<void> {
  for (const { manifest } of packages) {
    if (await onNpm(manifest.name)) {
      say(`${manifest.name} is already on npm.`);
      continue;
    }
    const dir = mkdtempSync(join(tmpdir(), 'placeholder-'));
    try {
      writeFileSync(join(dir, 'package.json'), `${JSON.stringify(placeholder(manifest), null, 2)}\n`);
      writeFileSync(join(dir, 'README.md'), `# ${manifest.name}\n\nThis version is empty. Install a later one.\n`);
      npm(['publish', dir, ...args]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

function trust(packages: Package[], args: string[]): void {
  const failed: string[] = [];
  for (const { manifest } of packages) {
    // A package that already has a trusted publisher fails, so go on to the others.
    const { status } = spawnSync('npm', ['trust', 'github', manifest.name, '--repo', REPOSITORY, '--file', WORKFLOW, '--allow-publish', '--yes', ...args], { cwd: ROOT, stdio: 'inherit' });
    if (status !== 0) failed.push(manifest.name);
    // npm asks for a pause between calls when setting up several packages.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
  }
  if (failed.length) throw new Error(`npm set no trusted publisher for ${failed.join(', ')}. To see what a package has, run npm trust list <package>.`);
}

async function main([command, ...args]: string[]): Promise<void> {
  const commands: Record<string, (packages: Package[], args: string[]) => void | Promise<void>> = { pack, check, publish, placeholders, trust };
  if (!command || !Object.hasOwn(commands, command)) throw new Error(`Usage: npm-packages.ts ${Object.keys(commands).join('|')}`);
  await commands[command](publicPackages(ROOT), args);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exitCode = 1;
  }
}
