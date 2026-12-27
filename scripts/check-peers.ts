/**
 * Every bare import in a package's source, except of another @boundarylabs package, must be one of
 * its peer dependencies, so the app that imports the package supplies one copy at its own version.
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const SPECIFIER = /(?:^|\n)\s*(?:import|export)(?!\s+type\b)[^'"]*?from\s+['"]([^'"]+)['"]|(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function packageName(specifier: string): string | null {
  if (specifier.startsWith('.') || specifier.startsWith('node:') || specifier.startsWith('@boundarylabs/')) return null;
  const parts = specifier.split('/');
  const name = specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  return builtinModules.includes(name) ? null : name;
}

export function missingPeers(root: string): string[] {
  const missing: string[] = [];
  const packagesDir = join(root, 'packages');
  for (const dir of readdirSync(packagesDir)) {
    const manifestPath = join(packagesDir, dir, 'package.json');
    if (!existsSync(manifestPath)) continue;
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { name: string; peerDependencies?: Record<string, string> };
    const peers = Object.keys(manifest.peerDependencies ?? {});
    const names = new Set<string>();
    const srcDir = join(packagesDir, dir, 'src');
    if (!existsSync(srcDir)) continue;
    for (const file of sources(srcDir)) {
      for (const match of readFileSync(file, 'utf8').matchAll(SPECIFIER)) {
        const name = packageName(match[1] ?? match[2]);
        if (name && !peers.includes(name)) names.add(name);
      }
    }
    for (const name of names) missing.push(`${manifest.name}: ${name}`);
  }
  return missing.sort();
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const missing = missingPeers(process.cwd());
  for (const line of missing) process.stderr.write(`Not a peer dependency: ${line}\n`);
  process.exit(missing.length ? 1 : 0);
}
