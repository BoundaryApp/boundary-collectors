import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '../..');

interface Manifest {
  version?: string;
  private?: boolean;
  license?: string;
  repository?: { type?: string; url?: string; directory?: string };
  publishConfig?: { access?: string };
  engines?: { node?: string };
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as Manifest;

const manifests = readdirSync(join(ROOT, 'packages'))
  .filter((dir) => existsSync(join(ROOT, 'packages', dir, 'package.json')))
  .map((dir) => [dir, read(`packages/${dir}/package.json`)] as const);

/** The template for a new source. Every other package is published to npm. */
const TEMPLATE = 'example-to-sqlite';

it('has sqlite-source as a workspace package', () => {
  expect(manifests.map(([dir]) => dir)).toContain('sqlite-source');
});

it.each([['the root', read('package.json')] as const, ...manifests])('%s depends on nothing outside the clone', (_dir, manifest) => {
  const { dependencies, devDependencies, optionalDependencies, peerDependencies } = manifest;
  for (const [name, range] of [dependencies, devDependencies, optionalDependencies, peerDependencies].flatMap((d) => Object.entries(d ?? {}))) {
    if (name.startsWith('@boundarylabs/')) expect([name, range]).toEqual([name, 'workspace:*']);
    expect([name, range]).toEqual([name, expect.not.stringMatching(/^(link|file|portal):|^[.~/]\.?\.?\//)]);
  }
});

it.each(manifests)('%s is MIT and declares the Node minimum', (dir, manifest) => {
  expect(manifest).toMatchObject({ license: 'MIT', engines: { node: '>=22.14' } });
  expect(readFileSync(join(ROOT, 'packages', dir, 'LICENSE'), 'utf8')).toBe(readFileSync(join(ROOT, 'LICENSE'), 'utf8'));
});

it('keeps only the template private', () => {
  expect(manifests.filter(([, manifest]) => manifest.private).map(([dir]) => dir)).toEqual([TEMPLATE]);
});

// npm refuses a trusted publish when the url isn't exactly the repository the workflow runs in.
it.each(manifests.filter(([dir]) => dir !== TEMPLATE))('%s is public and names this repository', (dir, manifest) => {
  expect(manifest.publishConfig).toEqual({ access: 'public' });
  expect(manifest.repository).toEqual({ type: 'git', url: 'git+https://github.com/BoundaryApp/boundary-collectors.git', directory: `packages/${dir}` });
});

it.each(manifests)('%s has the version of the newest changelog entry', (_dir, manifest) => {
  const newest = /^## v(\d+\.\d+\.\d+)$/m.exec(readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8'))?.[1];
  expect(newest).toBeDefined();
  expect(manifest.version).toBe(newest);
});

it('names no local path in a tracked file', () => {
  const { status, stdout } = spawnSync('git', ['grep', '-nIE', '(/Users|/home)/[A-Za-z]|\\.\\./Personal/|Documents/[W]ork'], { cwd: ROOT, encoding: 'utf8' });
  expect([status, stdout]).toEqual([1, '']);
});

it('tracks nothing in the private folders', () => {
  const { status, stdout } = spawnSync('git', ['ls-files', '--', 'docs/private', 'docs/superpowers', 'experiments'], { cwd: ROOT, encoding: 'utf8' });
  expect([status, stdout]).toEqual([0, '']);
});
