/**
 * The closed set of post-processors that extract-rules.json may name. Each is a pure
 * function of its input. They return null when the input can't be processed, which makes
 * the alternative fail so the next one is tried.
 *
 * Scalar processors (trim, number, lastNumber, lowercase, stripHtml, parsePackSize,
 * titleSuffixPackSize) map over arrays. splitLines and splitComma flatten. parseNutritionTable, colesNutrition,
 * woolworthsNutrition and splitAllergenStatement consume the whole value.
 *
 * Wrong-but-silent values are worse than unknown: the nutrition and pack-size parsers
 * return null for anything they can't fully account for (an unknown unit, an unknown
 * column or block, a duplicated nutrient), and the rules engine reports that as `invalid`.
 * A panel that is present but states nothing at all returns NOT_STATED, reported as
 * `not-found`.
 */
import type { Nutrients, Nutrition, Quantity } from '@/src/contract';
import type { PostProcessor } from './rules-schema';

type Value = unknown;

function mapScalar(v: Value, f: (s: unknown) => unknown): Value {
  if (Array.isArray(v)) {
    const out = v.map(f).filter((x) => x !== null && x !== undefined);
    return out.length > 0 ? out : null;
  }
  return f(v);
}

const asText = (v: unknown): string | null =>
  typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : null;

export function trim(v: Value): Value {
  return mapScalar(v, (s) => asText(s)?.replace(/\s+/g, ' ').trim() ?? null);
}

export function lowercase(v: Value): Value {
  return mapScalar(v, (s) => asText(s)?.toLowerCase() ?? null);
}

/** First number in the text, e.g. "$4.50" → 4.5, "1,234 kJ" → 1234. */
export function toNumber(s: unknown): number | null {
  if (typeof s === 'number') return Number.isFinite(s) ? s : null;
  if (typeof s !== 'string') return null;
  const m = /-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d*\.?\d+/.exec(s);
  if (!m) return null;
  const n = Number(m[0].replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

export function number(v: Value): Value {
  return mapScalar(v, toNumber);
}

/** Last number in the text: "/product/nut-bars-180g-8221386" → 8221386. Never negative. */
export function toLastNumber(s: unknown): number | null {
  if (typeof s === 'number') return Number.isFinite(s) && s >= 0 ? s : null;
  if (typeof s !== 'string') return null;
  const all = s.match(/\d+(?:\.\d+)?/g);
  const last = all?.[all.length - 1];
  if (last === undefined) return null;
  const n = Number(last);
  return Number.isFinite(n) ? n : null;
}

export function lastNumber(v: Value): Value {
  return mapScalar(v, toLastNumber);
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/**
 * Remove tags and decode common entities. Block ends (</p>, <br>, </li>, </tr>, </div>)
 * become newlines and cell ends (</td>, </th>) become tabs, so splitLines and
 * parseNutritionTable can read the structure.
 */
export function stripHtml(v: Value): Value {
  return mapScalar(v, (raw) => {
    const s = asText(raw);
    if (s === null) return null;
    return s
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/<\/(td|th)\s*>/gi, '\t')
      .replace(/<br\s*\/?>|<\/(p|li|tr|div|h[1-6])\s*>/gi, '\n')
      .replace(/<[^>]*>/g, '')
      .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (m, e: string) => {
        if (e[0] === '#') {
          const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
          return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
        }
        return ENTITIES[e.toLowerCase()] ?? m;
      })
      .replace(/[  ]+/g, ' ')
      .replace(/ *([\n\t]) */g, '$1')
      .trim();
  });
}

function flatSplit(v: Value, split: (s: string) => string[]): Value {
  const items = Array.isArray(v) ? v : [v];
  const out: string[] = [];
  for (const item of items) {
    const s = asText(item);
    if (s === null) continue;
    for (const part of split(s)) {
      const t = part.trim();
      if (t) out.push(t);
    }
  }
  return out.length > 0 ? out : null;
}

export function splitLines(v: Value): Value {
  return flatSplit(v, (s) => s.split(/\r?\n/));
}

/** Split on commas outside parentheses and brackets: "Milk, Soy (Lecithin, 322)" → 2 parts. */
export function splitComma(v: Value): Value {
  return flatSplit(v, (s) => {
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '(' || c === '[') depth++;
      else if ((c === ')' || c === ']') && depth > 0) depth--;
      else if (c === ',' && depth === 0) {
        parts.push(s.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(s.slice(start));
    return parts;
  });
}

// ── Pack size ────────────────────────────────────────────────────────────────

const UNITS: Record<string, Quantity['unit']> = {
  g: 'g',
  gm: 'g',
  gms: 'g',
  gram: 'g',
  grams: 'g',
  kg: 'kg',
  kgs: 'kg',
  kilogram: 'kg',
  kilograms: 'kg',
  ml: 'mL',
  millilitre: 'mL',
  millilitres: 'mL',
  milliliter: 'mL',
  milliliters: 'mL',
  l: 'L',
  lt: 'L',
  ltr: 'L',
  litre: 'L',
  litres: 'L',
  liter: 'L',
  liters: 'L',
  each: 'each',
  ea: 'each',
  pack: 'each',
  pk: 'each',
};

/** Marks a parsePackSize result that the page gives as approximate ("approx. 170g"). */
const APPROX: unique symbol = Symbol('approximate');

export type ApproxQuantity = Quantity & { [APPROX]: true };

/** True for a quantity parsePackSize marked as approximate. */
export function isApproximate(v: unknown): v is ApproxQuantity {
  return v !== null && typeof v === 'object' && APPROX in v;
}

const APPROX_PREFIX = /^(?:approx(?:imately|\.)?|about|around|ca\.|~)\s*/;
const APPROX_SUFFIX = /\s*\b(?:approx(?:imately|\.)?)$/;

/**
 * "500g" → 500 g, "1.25L" → 1.25 L, "6 x 375mL" → 2250 mL, "12 pack" → 12 each,
 * "each" → 1 each. "approx. 170g", "Approx. 50g (2 pieces)" and "170g approx" give the
 * quantity marked approximate (see isApproximate). After the unit, only a parenthesised
 * note or plain words may follow ("(2 pieces)", "bottle"); another number ("500g + 100g")
 * or an unknown unit makes the result null.
 */
export function packSizeOf(raw: unknown): Quantity | ApproxQuantity | null {
  let s = asText(raw)?.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!s) return null;
  let approximate = false;
  if (APPROX_PREFIX.test(s)) {
    approximate = true;
    s = s.replace(APPROX_PREFIX, '');
  }
  if (APPROX_SUFFIX.test(s)) {
    approximate = true;
    s = s.replace(APPROX_SUFFIX, '');
  }
  let q: Quantity | null = null;
  if (/^(1\s*)?(each|ea)$/.test(s)) q = { value: 1, unit: 'each' };
  else {
    const m = /^(?:(\d{1,4})\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*([a-z]+)\b(.*)$/.exec(s);
    if (!m) return null;
    const unit = UNITS[m[3] as string];
    if (!unit) return null;
    const rest = (m[4] as string).trim();
    if (rest !== '' && !/^\([^()]*\)$/.test(rest) && !/^[a-z][a-z ]*$/.test(rest)) return null;
    const value = Number(m[2]) * (m[1] ? Number(m[1]) : 1);
    if (!(value > 0) || value > 1_000_000) return null;
    q = { value: Math.round(value * 1000) / 1000, unit };
  }
  return approximate ? Object.assign(q, { [APPROX]: true as const }) : q;
}

export function parsePackSize(v: Value): Value {
  return mapScalar(v, packSizeOf);
}

/**
 * The pack size from the end of a product title: the text after the last "|", read with
 * packSizeOf. "Coles Baby Spinach | 120g" → 120 g. A title with no "|" gives null (the
 * size is never guessed from elsewhere in the name).
 */
export function titleSuffixPackSizeOf(raw: unknown): Quantity | ApproxQuantity | null {
  const s = asText(raw);
  if (s === null) return null;
  const bar = s.lastIndexOf('|');
  return bar < 0 ? null : packSizeOf(s.slice(bar + 1));
}

export function titleSuffixPackSize(v: Value): Value {
  return mapScalar(v, titleSuffixPackSizeOf);
}

// ── Nutrition table ──────────────────────────────────────────────────────────

type NutrientKey = keyof Nutrients;

/** Label patterns, most specific first (saturated before fat, sugars before carbohydrate). */
const LABELS: [NutrientKey, RegExp][] = [
  ['energyKj', /^energy\b/],
  ['proteinG', /^protein\b/],
  ['fatSaturatedG', /saturated/],
  ['fatTotalG', /^(-\s*)?(total\s+)?fat\b/],
  ['sugarsG', /sugars?\b/],
  ['dietaryFibreG', /fib(re|er)\b/],
  ['carbohydrateG', /^(-\s*)?(total\s+)?carbohydrates?\b/],
  ['sodiumMg', /^sodium\b/],
];

function cellsOf(row: unknown): string[] | null {
  if (typeof row === 'string') {
    const cells = row.includes('\t') ? row.split('\t') : row.split(/\s{2,}|\s*\|\s*/);
    return cells.map((c) => c.trim()).filter((c) => c.length > 0);
  }
  if (Array.isArray(row)) return row.map((c) => asText(c)?.trim() ?? '');
  if (row && typeof row === 'object') return Object.values(row).map((c) => asText(c)?.trim() ?? '');
  return null;
}

function rowsOf(v: Value): string[][] | null {
  const rows = typeof v === 'string' ? v.split(/\r?\n/) : Array.isArray(v) ? v : null;
  if (!rows) return null;
  const out: string[][] = [];
  for (const row of rows) {
    const cells = cellsOf(row);
    if (cells && cells.length > 0) out.push(cells);
  }
  return out;
}

/** A nutrient amount in the row's own unit, converted to kJ, g or mg as needed. */
function amount(key: NutrientKey, label: string, cell: string | undefined): number | null {
  if (cell === undefined) return null;
  const text = cell.toLowerCase();
  if (key === 'energyKj') {
    // Only kJ is accepted. A kcal/Cal-only value is not converted (unknown stays unknown).
    const kj = /(\d[\d,]*(?:\.\d+)?)\s*kj/.exec(text);
    if (kj) return toNumber(kj[1]);
    if (/k?cal/.test(text) || !/kj/.test(label)) return null;
    return toNumber(text);
  }
  if (!/\d/.test(text)) return null;
  const n = toNumber(text);
  if (n === null || n < 0) return null;
  if (key === 'sodiumMg') {
    const inGrams = /\d\s*g\b/.test(text) || (!/mg/.test(text) && /\(g\)/.test(label));
    return inGrams ? Math.round(n * 1000 * 1000) / 1000 : n;
  }
  if (/\d\s*mg\b/.test(text) || (!/\dg\b/.test(text) && /\(mg\)/.test(label))) {
    return Math.round((n / 1000) * 1e6) / 1e6;
  }
  return n;
}

function emptyNutrients(): Nutrients {
  return {
    energyKj: null,
    proteinG: null,
    fatTotalG: null,
    fatSaturatedG: null,
    carbohydrateG: null,
    sugarsG: null,
    sodiumMg: null,
  };
}

/**
 * Read an Australian nutrition information panel: rows of label + values, as text lines
 * (cells separated by tabs, `|` or 2+ spaces), arrays of cells, or objects (values in
 * order). A header row naming "per 100g/mL" (and optionally "per serve") sets the column
 * order. Without one, a 2-column table is read as label, per 100; a nutrient row with 3
 * or more cells can't be placed (per serve and per 100 could be either way round), so the
 * table is rejected rather than guessed at. Returns null if no nutrient is found, if a
 * row with values has no per-100 column, or if the same nutrient row appears twice with
 * a value.
 */
export function nutritionOf(v: Value): Nutrition | null {
  const rows = rowsOf(v);
  if (!rows || rows.length === 0) return null;
  let basis: Nutrition['basis'] = '100g';
  let per100Col: number | null = null;
  let serveCol: number | null = null;
  const per100 = emptyNutrients();
  const perServe = emptyNutrients();
  let found = 0;
  let foundServe = 0;
  // The label each nutrient was first read from. The same row twice ("Protein" with two
  // different values) can't be resolved, so the table is rejected rather than guessed at.
  const seen = new Map<NutrientKey, string>();

  for (const cells of rows) {
    const label = (cells[0] ?? '').toLowerCase();
    const entry = LABELS.find(([, re]) => re.test(label));
    // A nutrient row ("Fat, total | 9g | 100g") or "Serving size | 100g" is never a header.
    const maybeHeader = !entry && !/^serv/.test(label);
    const headerIdx100 = maybeHeader
      ? cells.findIndex((c) => /per\s*100\s*(g|ml)|100\s*(g|ml)/i.test(c))
      : -1;
    const headerIdxServe = maybeHeader ? cells.findIndex((c) => /per\s*serv/i.test(c)) : -1;
    if (headerIdx100 >= 0 || headerIdxServe >= 0) {
      // A header row with no label cell (its first cell is already a column heading)
      // is one column short of the data rows.
      const shift = headerIdx100 === 0 || headerIdxServe === 0 ? 1 : 0;
      if (headerIdx100 >= 0) {
        per100Col = headerIdx100 + shift;
        if (/ml/i.test(cells[headerIdx100] ?? '')) basis = '100mL';
      }
      if (headerIdxServe >= 0) serveCol = headerIdxServe + shift;
      continue;
    }
    if (!entry) continue;
    const [key] = entry;
    // Unknown beats a wrong value: with 3+ cells and no header naming per 100, the
    // per-100 column is a guess, so reject the whole table. So does a header naming
    // only "per serve": the second column is then per serve, not per 100.
    if (per100Col === null && (cells.length >= 3 || serveCol !== null)) return null;
    const c100 = per100Col ?? 1;
    const cServe = serveCol;
    const a = amount(key, label, cells[c100]);
    if (a !== null && seen.get(key) === label) return null;
    if (a !== null && !seen.has(key)) seen.set(key, label);
    if (a !== null && per100[key] == null) {
      per100[key] = a;
      found++;
    }
    if (cServe !== null) {
      const b = amount(key, label, cells[cServe]);
      if (b !== null && perServe[key] == null) {
        perServe[key] = b;
        foundServe++;
      }
    }
  }
  if (found === 0) return null;
  if (per100.dietaryFibreG === null) delete per100.dietaryFibreG;
  if (perServe.dietaryFibreG === null) delete perServe.dietaryFibreG;
  return { basis, per100, perServe: foundServe > 0 ? perServe : null };
}

export function parseNutritionTable(v: Value): Value {
  return nutritionOf(v);
}

// ── Structured nutrition (retailer JSON) ─────────────────────────────────────

/**
 * Thrown inside the structured parsers for anything they can't account for. Caught at the
 * top, where it becomes null (reported as `invalid`).
 */
class Unaccountable extends Error {}

const reject = (why: string): never => {
  throw new Unaccountable(why);
};

/** Structured nutrient labels, normalised (lowercase, no dashes or commas, no "(unit)"). */
const STRUCTURED_LABELS: Record<string, NutrientKey> = {
  energy: 'energyKj',
  protein: 'proteinG',
  fat: 'fatTotalG',
  'fat total': 'fatTotalG',
  'total fat': 'fatTotalG',
  saturated: 'fatSaturatedG',
  'fat saturated': 'fatSaturatedG',
  'saturated fat': 'fatSaturatedG',
  carbohydrate: 'carbohydrateG',
  carbohydrates: 'carbohydrateG',
  'carbohydrate total': 'carbohydrateG',
  'total carbohydrate': 'carbohydrateG',
  sugar: 'sugarsG',
  sugars: 'sugarsG',
  'sugars total': 'sugarsG',
  'total sugars': 'sugarsG',
  fibre: 'dietaryFibreG',
  fiber: 'dietaryFibreG',
  'dietary fibre': 'dietaryFibreG',
  'dietary fiber': 'dietaryFibreG',
  sodium: 'sodiumMg',
};

/**
 * A row label → the nutrient it states, plus a unit given in the label ("Energy (kJ)").
 * Labels not in the list (trans fat, calcium, added sugars, …) are ignored: their values
 * are never used, so they can't be misread.
 */
function structuredLabel(raw: unknown): { key: NutrientKey | null; unit: string } {
  if (typeof raw !== 'string') return reject('row without a label');
  let label = raw.toLowerCase();
  let unit = '';
  const u = /\(\s*(kj|cal|kcal|g|mg)\s*\)/.exec(label);
  if (u) {
    unit = u[1] as string;
    label = label.replace(u[0], ' ');
  }
  label = label
    .replace(/[-–—,.:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { key: STRUCTURED_LABELS[label] ?? null, unit };
}

const SKIP = Symbol('skip');

/** Empty, or only dashes ("-", "–", "—"): the panel's way of saying "not stated". */
const isPlaceholder = (text: string): boolean => /^[-–—\s]*$/.test(text);

/**
 * Returned by a nutrition post-processor when the panel is there but states nothing at all
 * (every value a placeholder). The rules engine treats it as not found, not invalid: the
 * page has no nutrition data, and that is unknown, not an extraction failure.
 */
export const NOT_STATED: unique symbol = Symbol('notStated');

/**
 * One nutrient value in the panel's own unit, converted to kJ, g or mg (sodium). Returns
 * null for "not stated" (empty, or a bare dash: Woolworths writes "-" for a nutrient the
 * label doesn't give) and for a value given only as a bound ("LESS THAN 1 g", "<1g"),
 * SKIP for energy given in Cal/kcal (never converted), and rejects anything else it can't
 * read: no number, a range, an unknown unit or a unit of the wrong kind.
 */
function structuredAmount(
  key: NutrientKey,
  labelUnit: string,
  raw: unknown,
): number | null | typeof SKIP {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    if (!labelUnit) reject(`bare number for ${key}`);
    return structuredAmount(key, labelUnit, `${raw}`);
  }
  if (typeof raw !== 'string') return reject(`value for ${key} is not text`);
  const text = raw
    .toLowerCase()
    .replace(/(\d),(\d{3})/g, '$1$2')
    .trim();
  if (isPlaceholder(text)) return null;
  if (/^(less than|<|lt\b)/.test(text)) return null;
  const m = /^(\d+(?:\.\d+)?)\s*([a-z]*)$/.exec(text);
  if (!m) return reject(`unreadable value for ${key}: ${raw}`);
  const n = Number(m[1]);
  const unit = (m[2] as string) || labelUnit;
  if (key === 'energyKj') {
    if (unit === 'kj') return n;
    if (unit === 'cal' || unit === 'kcal') return SKIP;
    return reject(`energy unit "${unit}"`);
  }
  if (key === 'sodiumMg') {
    if (unit === 'mg') return n;
    if (unit === 'g') return Math.round(n * 1000 * 1e6) / 1e6;
    return reject(`sodium unit "${unit}"`);
  }
  if (unit === 'g') return n;
  if (unit === 'mg') return Math.round((n / 1000) * 1e6) / 1e6;
  return reject(`${key} unit "${unit}"`);
}

/** Collects one block (per 100 or per serve). A nutrient stated twice is rejected. */
class Block {
  readonly values: Partial<Record<NutrientKey, number | null>> = {};
  add(label: unknown, raw: unknown): void {
    const { key, unit } = structuredLabel(label);
    if (key === null) return;
    const a = structuredAmount(key, unit, raw);
    if (a === SKIP) return;
    if (key in this.values) reject(`${key} stated twice`);
    this.values[key] = a;
  }
  /** null if the block states no nutrient at all. */
  nutrients(): Nutrients | null {
    const n = emptyNutrients();
    let found = 0;
    for (const [k, v] of Object.entries(this.values) as [NutrientKey, number | null][]) {
      n[k] = v;
      if (v !== null) found++;
    }
    if (!('dietaryFibreG' in this.values)) delete n.dietaryFibreG;
    return found > 0 ? n : null;
  }
}

type Column = 'per100' | 'perServe';

/** A block title or column key: per 100 or per serve. Anything else is rejected. */
function columnOf(heading: unknown): Column {
  if (typeof heading !== 'string') return reject('heading is not text');
  const h = heading.toLowerCase();
  const serve = /per\s*serv/.test(h);
  const hundred = /per\s*100\s*(g|ml)/.test(h);
  if (serve === hundred) return reject(`unknown column "${heading}"`);
  return serve ? 'perServe' : 'per100';
}

/**
 * The basis from the per-100 heading. Both retailers write "100g/ml" or "100g / 100mL";
 * then the serving size's unit decides (a solid is served in g, a liquid in mL). If it
 * still can't be told, the whole panel is rejected.
 */
function basisOf(heading: string, servingSize: unknown): Nutrition['basis'] {
  const h = heading.toLowerCase();
  const g = /100\s*g/.test(h);
  const ml = /100\s*ml|\/\s*ml/.test(h);
  if (g && !ml) return '100g';
  if (ml && !g) return '100mL';
  const serve = packSizeOf(servingSize);
  if (serve?.unit === 'g' || serve?.unit === 'kg') return '100g';
  if (serve?.unit === 'mL' || serve?.unit === 'L') return '100mL';
  return reject(`can't tell 100g from 100mL in "${heading}"`);
}

function assemble(blocks: Map<Column, Block>, heading100: string, servingSize: unknown): Nutrition {
  const per100 = blocks.get('per100')?.nutrients() ?? reject('no per-100 values');
  const perServe = blocks.get('perServe')?.nutrients() ?? null;
  return { basis: basisOf(heading100, servingSize), per100, perServe };
}

function guarded(f: () => Nutrition): Nutrition | null {
  try {
    return f();
  } catch (e) {
    if (e instanceof Unaccountable) return null;
    throw e;
  }
}

/**
 * Coles `product.nutrition`: `{ servingSize, breakdown: [{ title: "Per Serving" |
 * "Per 100g/ml", nutrients: [{ nutrient, value }] }] }`. Blocks are told apart by title,
 * never by position.
 */
export function colesNutritionOf(v: Value): Nutrition | null {
  return guarded(() => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return reject('not an object');
    const o = v as Record<string, unknown>;
    if (!Array.isArray(o.breakdown)) return reject('no breakdown');
    const blocks = new Map<Column, Block>();
    let heading100 = '';
    for (const b of o.breakdown) {
      if (!b || typeof b !== 'object') return reject('block is not an object');
      const { title, nutrients } = b as Record<string, unknown>;
      const col = columnOf(title);
      if (blocks.has(col)) reject(`two ${col} blocks`);
      if (!Array.isArray(nutrients)) return reject('block without nutrients');
      const block = new Block();
      for (const row of nutrients) {
        if (!row || typeof row !== 'object') return reject('row is not an object');
        const r = row as Record<string, unknown>;
        block.add(r.nutrient, r.value);
      }
      blocks.set(col, block);
      if (col === 'per100') heading100 = title as string;
    }
    return assemble(blocks, heading100, o.servingSize);
  });
}

/**
 * Woolworths `pdDetails.NutritionalInformation`: rows `{ Name, Values: { "Quantity Per
 * Serving": "696.0kJ", "Quantity Per 100g / 100mL": "1740.0kJ" }, ServingSize }`. Columns
 * are told apart by their key, never by position; every row must give the same
 * ServingSize.
 */
export function woolworthsNutritionOf(v: Value): Nutrition | typeof NOT_STATED | null {
  if (Array.isArray(v) && v.length > 0 && v.every(statesNothing)) return NOT_STATED;
  return guarded(() => {
    if (!Array.isArray(v) || v.length === 0) return reject('not a list of rows');
    const blocks = new Map<Column, Block>();
    let heading100 = '';
    let servingSize: unknown;
    for (const row of v) {
      if (!row || typeof row !== 'object' || Array.isArray(row))
        return reject('row is not an object');
      const { Name, Values, ServingSize } = row as Record<string, unknown>;
      if (!Values || typeof Values !== 'object' || Array.isArray(Values))
        return reject('no Values');
      if (ServingSize !== undefined && ServingSize !== null && ServingSize !== '') {
        if (servingSize !== undefined && servingSize !== ServingSize)
          reject('serving sizes differ');
        servingSize = ServingSize;
      }
      for (const [heading, raw] of Object.entries(Values)) {
        const col = columnOf(heading);
        if (col === 'per100') {
          if (heading100 && heading100 !== heading) reject('two per-100 columns');
          heading100 = heading;
        }
        let block = blocks.get(col);
        if (!block) {
          block = new Block();
          blocks.set(col, block);
        }
        block.add(Name, raw);
      }
    }
    return assemble(blocks, heading100, servingSize);
  });
}

/** A Woolworths row whose every value is a placeholder ("-", empty or null). */
function statesNothing(row: unknown): boolean {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
  const { Values } = row as Record<string, unknown>;
  if (!Values || typeof Values !== 'object' || Array.isArray(Values)) return false;
  return Object.values(Values).every(
    (raw) => raw === null || raw === undefined || (typeof raw === 'string' && isPlaceholder(raw)),
  );
}

// ── Allergen statement ───────────────────────────────────────────────────────

const ALLERGEN_SPLIT: unique symbol = Symbol('allergenSplit');

/** Both halves of an allergen statement. Each allergen field takes its own half. */
export interface AllergenSplit {
  contains: string[];
  mayContain: string[];
  [ALLERGEN_SPLIT]: true;
}

export function isAllergenSplit(v: unknown): v is AllergenSplit {
  return v !== null && typeof v === 'object' && ALLERGEN_SPLIT in v;
}

function allergenList(s: string): string[] {
  const parts = splitComma(s.replace(/[.;]\s*$/, ''));
  return Array.isArray(parts)
    ? parts.map((p) => String(p).replace(/[.;]$/, '').trim()).filter(Boolean)
    : [];
}

/**
 * One statement holding both lists, as Coles publishes it:
 * "Contains Egg, Gluten, Milk<br/>May Contain Pine Nut, Sesame" →
 * { contains: [Egg, Gluten, Milk], mayContain: [Pine Nut, Sesame] }. Either half may be
 * absent. Null for anything else: text before the "May contain" half that doesn't start
 * with "Contains", two "May contain" markers, or other precautionary wording ("may be
 * present", "traces") that would otherwise land in the contains list.
 */
export function allergenStatementOf(v: Value): AllergenSplit | null {
  const text = asText(stripHtml(v));
  if (!text) return null;
  const s = text.replace(/\s+/g, ' ').trim();
  const markers = s.match(/\bmay\s+contain\b/gi) ?? [];
  if (markers.length > 1) return null;
  const at = markers.length === 1 ? s.search(/\bmay\s+contain\b/i) : s.length;
  let before = s.slice(0, at).trim();
  const after = s
    .slice(at)
    .replace(/^may\s+contain\s*(?:traces\s+of\s*)?:?\s*/i, '')
    .trim();
  if (before !== '') {
    const m = /^contains\b\s*:?\s*/i.exec(before);
    if (!m) return null;
    before = before.slice(m[0].length);
    if (/\b(may|traces?|present|free)\b/i.test(before)) return null;
  }
  if (/\b(contains|may|present|free)\b/i.test(after)) return null;
  const contains = allergenList(before);
  const mayContain = allergenList(after);
  if (contains.length === 0 && mayContain.length === 0) return null;
  return { contains, mayContain, [ALLERGEN_SPLIT]: true };
}

export const POST: Record<PostProcessor, (v: Value) => Value> = {
  trim,
  number,
  splitLines,
  splitComma,
  lowercase,
  stripHtml,
  parseNutritionTable,
  parsePackSize,
  lastNumber,
  splitAllergenStatement: allergenStatementOf,
  colesNutrition: colesNutritionOf,
  woolworthsNutrition: woolworthsNutritionOf,
  titleSuffixPackSize,
};
