import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { checkPacked, onNpm, placeholder, publicPackages } from '../npm-packages.ts';

function fakeRepo(manifests: Record<string, object>): string {
  const root = mkdtempSync(join(tmpdir(), 'npm-'));
  for (const [dir, manifest] of Object.entries(manifests)) {
    mkdirSync(join(root, 'packages', dir), { recursive: true });
    writeFileSync(join(root, 'packages', dir, 'package.json'), JSON.stringify({ name: `@x/${dir}`, version: '1.0.0', ...manifest }));
  }
  return root;
}

const on = (...names: string[]) => ({ dependencies: Object.fromEntries(names.map((name) => [`@x/${name}`, 'workspace:*'])) });

it('orders packages after their dependencies and leaves out private ones', () => {
  const root = fakeRepo({ a: on('m', 'z'), b: { ...on('z'), private: true }, m: on('z'), z: {} });
  expect(publicPackages(root).map(({ manifest }) => manifest.name)).toEqual(['@x/z', '@x/m', '@x/a']);
});

it('refuses a public package that depends on a private one, and a cycle', () => {
  expect(() => publicPackages(fakeRepo({ a: on('b'), b: { private: true } }))).toThrow('@x/a depends on @x/b, which is private.');
  expect(() => publicPackages(fakeRepo({ a: on('b'), b: on('a') }))).toThrow('@x/a > @x/b > @x/a');
});

it('publishes the shared packages of this repository first', () => {
  const names = publicPackages(join(import.meta.dirname, '../..')).map(({ manifest }) => manifest.name.replace('@boundarylabs/', ''));
  expect(names[0]).toBe('sqlite-source');
  expect(names).toHaveLength(11);
  expect(names).not.toContain('example-to-sqlite');
});

it('accepts only the exact versions packed together', () => {
  const versions = new Map([['a', '1.0.0'], ['b', '1.0.0']]);
  const packed = (range: string) => ({ name: 'a', version: '1.0.0', dependencies: { b: range } });
  expect(() => checkPacked(packed('1.0.0'), versions)).not.toThrow();
  expect(() => checkPacked(packed('workspace:*'), versions)).toThrow('b workspace:*');
  expect(() => checkPacked(packed('0.9.0'), versions)).toThrow('b 0.9.0, not 1.0.0');
  expect(() => checkPacked({ name: 'a', version: '0.9.0' }, versions)).toThrow('packed as 0.9.0');
});

it('asks npm for a version and throws on an answer that says nothing about it', async () => {
  const urls: string[] = [];
  const answer = (status: number) => async (url: string) => {
    urls.push(url);
    return { status };
  };
  expect(await onNpm('@x/a', '1.0.0', answer(200))).toBe(true);
  expect(await onNpm('@x/a', undefined, answer(404))).toBe(false);
  await expect(onNpm('@x/a', '1.0.0', answer(503))).rejects.toThrow('npm answered 503 when asked for @x/a@1.0.0.');
  expect(urls.slice(0, 2)).toEqual(['https://registry.npmjs.org/@x%2fa/1.0.0', 'https://registry.npmjs.org/@x%2fa']);
});

it('makes a placeholder with no code, dependencies or commands', () => {
  const manifest = { name: '@x/a', version: '1.0.0', description: 'd', license: 'MIT', repository: { url: 'u' }, bin: { a: 'a.js' }, ...on('b') };
  expect(placeholder(manifest)).toEqual({ name: '@x/a', version: '0.0.0', description: 'd', license: 'MIT', repository: { url: 'u' }, publishConfig: { access: 'public' } });
});
