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
