// Lookup index over data/additives.yaml. The YAML is parsed at build time
// (scripts/yaml-plugin.ts) and bundled as JSON; it is schema-checked by
// `pnpm validate:data` in CI and by src/evidence/evidence.test.ts, so it is not
// re-validated here at runtime.

import additivesData from '@/data/additives.yaml';
import { entryKeys, lookupKey } from './normalise';
import type { AdditiveEntry, AdditivesFile } from './schema';

export type { AdditiveEntry } from './schema';

/** Build a lookup map: every INS number, E-number, name and alias → entry. */
export function buildIndex(entries: readonly AdditiveEntry[]): Map<string, AdditiveEntry> {
  const index = new Map<string, AdditiveEntry>();
  for (const entry of entries) {
    for (const key of entryKeys(entry)) if (!index.has(key)) index.set(key, entry);
  }
  return index;
}

/**
 * Resolve a number, name or alias against an index. Accepts label forms such as
 * "E471", "ins 322(i)", "322i", "colour (102)" and "Acidity Regulator (Malic Acid)".
 * For "outer (inner)" forms that aren't a class prefix, such as
 * "Titanium dioxide (171)", tries the whole string, then the inner part, then the
 * outer part. Number-shaped queries only ever match exactly.
 */
export function lookupIn(
  index: ReadonlyMap<string, AdditiveEntry>,
  query: string,
): AdditiveEntry | undefined {
  const key = lookupKey(query);
  const hit = index.get(key);
  // A number-shaped query ("322(ii)") must match exactly: never fall back to "322".
  if (hit || key.startsWith('#')) return hit;
  const m = /^\s*([^()]+?)\s*\((.+)\)\s*$/.exec(query);
  if (!m?.[1] || !m[2]) return undefined;
  return index.get(lookupKey(m[2])) ?? index.get(lookupKey(m[1]));
}

export const additives: readonly AdditiveEntry[] = (additivesData as AdditivesFile).additives;

const index = buildIndex(additives);

/** Look up an additive by INS number, E-number, name or alias. */
export function lookup(numberOrNameOrAlias: string): AdditiveEntry | undefined {
  return lookupIn(index, numberOrNameOrAlias);
}
