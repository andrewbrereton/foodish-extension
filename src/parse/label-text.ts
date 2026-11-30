// Label text that is not an ingredient, from data/fortificants.yaml and
// data/preambles.yaml. The YAML is parsed at build time and schema-checked by
// `pnpm validate:data` and tests, so it is not re-validated here.
//
// Matching is on normalised text (src/evidence's normaliseName: lower case,
// punctuation to spaces), whole term only. Preamble prefixes are plain text
// compared with the start of a sentence, never patterns.

import fortificantsData from '@/data/fortificants.yaml';
import preamblesData from '@/data/preambles.yaml';
import { normaliseName } from '@/src/evidence/normalise';
import type { FortificantsFile, PreamblesFile } from './label-text-schema';

const fortificants = fortificantsData as FortificantsFile;
const preambles = preamblesData as PreamblesFile;

/** "&" as "and", then normalised: "Vitamins & Minerals" → "vitamins and minerals". */
function key(text: string): string {
  return normaliseName(text.replace(/&/g, ' and '));
}

const anywhere = new Set(fortificants.fortificants.flatMap((f) => f.terms));
const inGroup = new Set([
  ...anywhere,
  ...fortificants.fortificants.flatMap((f) => f.group_terms ?? []),
]);
const groupNames = new Set(fortificants.group_names);

/**
 * True if `text` names a recognised vitamin or mineral fortificant. With `underGroup`
 * (the item sits in a "Vitamins (…)" or "Minerals (…)" list), names that elsewhere
 * mean an additive ("Riboflavin", "Calcium Carbonate") or nothing ("B12") count too.
 */
export function isFortificant(text: string, underGroup: boolean): boolean {
  const k = key(text);
  return (underGroup ? inGroup : anywhere).has(k);
}

/** True if `text` is a heading such as "Vitamins" or "Minerals" that lists fortificants. */
export function isFortificantGroup(text: string): boolean {
  return groupNames.has(key(text));
}

/** True if a sentence starts with a known non-ingredient prefix ("Made in Australia from …"). */
export function isPreamble(sentence: string): boolean {
  const k = normaliseName(sentence);
  return preambles.prefixes.some((p) => k === p || k.startsWith(`${p} `));
}
