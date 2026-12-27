import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '../..');

interface Manifest {
  private?: boolean;
  license?: string;
  engines?: { node?: string };
  dependencies?: Record<string, string>;
}

const manifests = readdirSync(join(ROOT, 'packages')).map((dir) =>
  [dir, JSON.parse(readFileSync(join(ROOT, 'packages', dir, 'package.json'), 'utf8')) as Manifest] as const);

it('has sqlite-source as a workspace package', () => {
  expect(manifests.map(([dir]) => dir)).toContain('sqlite-source');
});

it.each(manifests)('%s takes @boundarylabs packages from this workspace', (_dir, manifest) => {
  for (const [name, range] of Object.entries(manifest.dependencies ?? {})) {
    if (name.startsWith('@boundarylabs/')) expect([name, range]).toEqual([name, 'workspace:*']);
  }
});

it.each(manifests)('%s is private, MIT and declares the Node minimum', (dir, manifest) => {
  expect(manifest).toMatchObject({ private: true, license: 'MIT', engines: { node: '>=22.14' } });
  expect(readFileSync(join(ROOT, 'packages', dir, 'LICENSE'), 'utf8')).toBe(readFileSync(join(ROOT, 'LICENSE'), 'utf8'));
});

it('names no local path in a tracked file', () => {
  const { status, stdout } = spawnSync('git', ['grep', '-nIE', '(/Users|/home)/[A-Za-z]|\\.\\./Personal/', '--', '.', ':!docs/superpowers'], { cwd: ROOT, encoding: 'utf8' });
  expect([status, stdout]).toEqual([1, '']);
});
