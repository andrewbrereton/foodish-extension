/**
 * content_hash: SHA-256 over the normalised ingredients, allergens, nutrition and pack size.
 *
 * The exact algorithm is specified in src/contract/README.md, and the golden vectors in
 * tests/fixtures/hash/vectors.json pin it. Any change here changes every hash in the
 * dataset: bump HASH_VERSION and update the vectors in both repos.
 *
 * Runs in browsers and Cloudflare Workers (WebCrypto, no Node or DOM APIs).
 */
import type { ExtractedProduct, Nutrients, Nutrition, Quantity } from './schemas';

export const HASH_VERSION = 1;

/** The product fields the hash covers. */
export type HashInput = Pick<
  ExtractedProduct,
  'ingredientsRaw' | 'allergens' | 'nutrition' | 'packSize'
>;

// Step 2: typographic variants → ASCII. Code points are numeric so that no editor or
// tool can silently change them.
const CHAR_GROUPS: readonly [to: string, from: readonly number[]][] = [
  // single quotes, apostrophes, primes, acute and grave accents
  ["'", [0x2018, 0x2019, 0x201a, 0x201b, 0x2032, 0x00b4, 0x0060, 0xff07]],
  // double quotes, double prime, guillemets
  ['"', [0x201c, 0x201d, 0x201e, 0x201f, 0x2033, 0x00ab, 0x00bb, 0xff02]],
  // hyphens, dashes, minus signs
  ['-', [0x2010, 0x2011, 0x2012, 0x2013, 0x2014, 0x2015, 0x2212, 0xfe58, 0xfe63, 0xff0d]],
  // brackets
  ['(', [0xff08]],
  [')', [0xff09]],
  ['[', [0xff3b, 0x3010, 0x3014]],
  [']', [0xff3d, 0x3011, 0x3015]],
  ['{', [0xff5b]],
  ['}', [0xff5d]],
  // full-width punctuation
  [',', [0xff0c]],
  [';', [0xff1b]],
  [':', [0xff1a]],
  ['.', [0xff0e]],
  ['%', [0xff05]],
];
const CHAR_MAP = new Map<string, string>(
  CHAR_GROUPS.flatMap(([to, from]) => from.map((cp) => [String.fromCodePoint(cp), to] as const)),
);
const CHAR_MAP_RE = new RegExp(
  `[${CHAR_GROUPS.flatMap(([, from]) => from.map((cp) => `\\u{${cp.toString(16)}}`)).join('')}]`,
  'gu',
);

// Step 3: invisible characters, removed.
const INVISIBLE_RE = /\u00AD|\u200B|\u200C|\u200D|\u2060|\uFEFF/g;

// Step 6: whitespace (explicit list so that reimplementations match).
const WS =
  '\\t\\n\\v\\f\\r \\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000';
const WS_RUN_RE = new RegExp(`[${WS}]+`, 'g');

// Step 5: decimals with trailing zeros in the fraction, e.g. 1.50 → 1.5, 2.0 → 2.
const DECIMAL_RE = /(?<![\d.])(\d+)\.(\d+)(?![\d]|\.\d)/g;

/**
 * Normalise free text (ingredients, allergen names). Never reorders anything.
 * See src/contract/README.md, "Text normalisation".
 */
export function normaliseText(input: string): string {
  let s = input.normalize('NFC'); // 1
  s = s.replace(CHAR_MAP_RE, (c) => CHAR_MAP.get(c) ?? c); // 2
  s = s.replace(INVISIBLE_RE, ''); // 3
  s = s.toLowerCase(); // 4
  s = s.replace(DECIMAL_RE, (_, int: string, frac: string) => {
    const f = frac.replace(/0+$/, '');
    return f ? `${int}.${f}` : int;
  }); // 5
  s = s.replace(WS_RUN_RE, ' '); // 6
  s = s.replace(/ ([,;:.)\]%])/g, '$1'); // 7: no space before closing punctuation
  s = s.replace(/([([]) /g, '$1'); // 8: no space after opening brackets
  s = s.replace(/^ | $/g, ''); // 9: trim (runs are already a single U+0020)
  return s.normalize('NFC'); // 10
}

/**
 * Canonical number: rounded to 3 decimal places (half away from zero), then written as the
 * shortest round-trip decimal (ECMAScript Number::toString). -0 becomes 0.
 */
export function canonicalNumber(n: number): number {
  if (!Number.isFinite(n)) throw new RangeError(`not a finite number: ${n}`);
  const r = Math.sign(n) * Math.round(Math.abs(n) * 1000);
  return r / 1000 + 0; // + 0 turns -0 into 0
}

const NUTRIENT_KEYS = [
  'energyKj',
  'proteinG',
  'fatTotalG',
  'fatSaturatedG',
  'carbohydrateG',
  'sugarsG',
  'dietaryFibreG',
  'sodiumMg',
] as const satisfies readonly (keyof Nutrients)[];

function canonicalNutrients(n: Nutrients | null): string {
  if (n === null) return 'null';
  const parts = NUTRIENT_KEYS.map((k) => {
    const v = n[k];
    return `${JSON.stringify(k)}:${v == null ? 'null' : canonicalNumber(v)}`;
  });
  return `{${parts.join(',')}}`;
}

function canonicalNutrition(n: Nutrition): string {
  return `{"basis":${JSON.stringify(n.basis)},"per100":${canonicalNutrients(n.per100)},"perServe":${canonicalNutrients(n.perServe)}}`;
}

const UNIT_FACTORS: Record<Quantity['unit'], [unit: string, factor: number]> = {
  g: ['g', 1],
  kg: ['g', 1000],
  mL: ['mL', 1],
  L: ['mL', 1000],
  each: ['each', 1],
};

function canonicalQuantity(q: Quantity | null): string {
  if (q === null) return 'null';
  const [unit, factor] = UNIT_FACTORS[q.unit];
  return `{"value":${canonicalNumber(q.value * factor)},"unit":${JSON.stringify(unit)}}`;
}

function canonicalTextList(list: readonly string[]): string {
  const items = list.map(normaliseText).filter((s) => s !== '');
  return `[${items.map((s) => JSON.stringify(s)).join(',')}]`;
}

/** The exact string that contentHash() digests. Exposed for tests and debugging. */
export function canonicalContent(p: HashInput): string {
  const ingredients = p.ingredientsRaw === null ? '' : normaliseText(p.ingredientsRaw);
  return (
    `{"hashVersion":${HASH_VERSION}` +
    `,"ingredients":${ingredients === '' ? 'null' : JSON.stringify(ingredients)}` +
    `,"allergens":{"contains":${canonicalTextList(p.allergens.contains)},"mayContain":${canonicalTextList(p.allergens.mayContain)}}` +
    `,"nutrition":${canonicalNutrition(p.nutrition)}` +
    `,"packSize":${canonicalQuantity(p.packSize)}}`
  );
}

/** SHA-256 of canonicalContent(p) as UTF-8, in lowercase hex. */
export async function contentHash(p: HashInput): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalContent(p));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
