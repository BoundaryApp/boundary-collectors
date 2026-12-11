import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { missingPeers } from '../check-peers.ts';

function fakeRepo(pkg: object, source: string): string {
  const root = mkdtempSync(join(tmpdir(), 'peers-'));
  mkdirSync(join(root, 'packages', 'a', 'src', '__tests__'), { recursive: true });
  writeFileSync(join(root, 'packages', 'a', 'package.json'), JSON.stringify(pkg));
  writeFileSync(join(root, 'packages', 'a', 'src', 'index.ts'), source);
  writeFileSync(join(root, 'packages', 'a', 'src', '__tests__', 'x.test.ts'), "import { it } from 'vitest';");
  return root;
}

it('reports a bare import that is not a peer dependency', () => {
  const root = fakeRepo(
    { name: '@boundarylabs/a', peerDependencies: { 'better-sqlite3': '^13.0.3' } },
    "import Database from 'better-sqlite3';\nimport { io } from 'socket.io-client';\nimport x from './x.ts';\nimport { join } from 'node:path';\nimport { s } from '@boundarylabs/infra-schema';\nexport { y } from 'left-pad/sub';"
  );
  expect(missingPeers(root)).toEqual(['@boundarylabs/a: left-pad', '@boundarylabs/a: socket.io-client']);
});

it('ignores test files and type-only imports of node builtins', () => {
  const root = fakeRepo({ name: '@boundarylabs/a' }, "import type { Server } from 'http';");
  expect(missingPeers(root)).toEqual([]);
});
