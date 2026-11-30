import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

// The backend vendors src/contract alone (via the git submodule), so nothing in it may reach
// outside the directory. zod is the only allowed package.
const CONTRACT_DIR = resolve(import.meta.dirname, '../../src/contract');
const ALLOWED_PACKAGES = new Set(['zod']);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|js|mjs)$/.test(entry.name) ? [path] : [];
  });
}

/** Specifiers of static imports/re-exports, dynamic import() and require(). */
function specifiers(source: string): string[] {
  const patterns = [
    /\b(?:import|export)\s[^'"]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  return patterns.flatMap((re) => Array.from(source.matchAll(re), (m) => m[1] ?? ''));
}

function isInsideContract(file: string, specifier: string): boolean {
  if (!specifier.startsWith('.')) return false;
  const rel = relative(CONTRACT_DIR, resolve(dirname(file), specifier));
  return rel !== '..' && !rel.startsWith(`..${sep}`);
}

describe('src/contract imports', () => {
  const files = sourceFiles(CONTRACT_DIR);

  it('finds the contract sources', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it('imports nothing outside src/contract except zod', () => {
    const offending = files.flatMap((file) =>
      specifiers(readFileSync(file, 'utf8'))
        .filter((s) => !ALLOWED_PACKAGES.has(s) && !isInsideContract(file, s))
        .map((s) => `${relative(CONTRACT_DIR, file)}: ${s}`),
    );
    expect(offending).toEqual([]);
  });

  it('detects imports that leave the directory', () => {
    const file = join(CONTRACT_DIR, 'x.ts');
    expect(isInsideContract(file, './schemas')).toBe(true);
    expect(isInsideContract(file, '../extract/types')).toBe(false);
    expect(isInsideContract(file, '@/src/score')).toBe(false);
    expect(specifiers("import type { A } from './a';\nexport * from '../b';\nimport 'c';")).toEqual(
      ['./a', '../b', 'c'],
    );
  });
});
