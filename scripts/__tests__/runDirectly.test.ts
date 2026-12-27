import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// A path Node percent-encodes in import.meta.url, holding a package with an undeclared import and no git repository.
function checkoutWithSpace(): string {
  const root = join(mkdtempSync(join(tmpdir(), 'run-')), 'with space');
  mkdirSync(join(root, 'packages/a/src'), { recursive: true });
  writeFileSync(join(root, 'package.json'), '{"type":"module"}');
  writeFileSync(join(root, 'packages/a/package.json'), '{"name":"a"}');
  writeFileSync(join(root, 'packages/a/src/index.ts'), "import x from 'left-pad';");
  for (const name of ['check-peers.ts', 'build-standalone.ts', 'npm-packages.ts']) cpSync(join(import.meta.dirname, '..', name), join(root, 'scripts', name));
  return root;
}

it.each([
  ['check-peers.ts', 'Not a peer dependency: a: left-pad'],
  ['build-standalone.ts', 'not a git repository'],
  ['npm-packages.ts', 'Usage: npm-packages.ts'],
])('%s runs from a path with a space', (name, message) => {
  const root = checkoutWithSpace();
  const { status, stderr } = spawnSync(process.execPath, [join(root, 'scripts', name)], { cwd: root, encoding: 'utf8' });
  expect([status, stderr]).toEqual([1, expect.stringContaining(message)]);
});
