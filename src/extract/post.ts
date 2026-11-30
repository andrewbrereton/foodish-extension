/**
 * The closed set of post-processors that extract-rules.json may name. Each is a pure
 * function of its input. They return null when the input can't be processed, which makes
 * the alternative fail so the next one is tried.
 *
 * Scalar processors (trim, number, lowercase, stripHtml, parsePackSize) map over arrays.
 * splitLines and splitComma flatten. parseNutritionTable consumes the whole value.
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

/**
 * "500g" → 500 g, "1.25L" → 1.25 L, "6 x 375mL" → 2250 mL, "12 pack" → 12 each,
 * "each" → 1 each. Anything else → null.
 */
export function packSizeOf(raw: unknown): Quantity | null {
  const s = asText(raw)?.toLowerCase().trim();
  if (!s) return null;
  if (/^(1\s*)?(each|ea)$/.test(s)) return { value: 1, unit: 'each' };
  const m = /^(?:(\d{1,4})\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*([a-z]+)\b/.exec(s);
  if (!m) return null;
  const unit = UNITS[m[3] as string];
  if (!unit) return null;
  const value = Number(m[2]) * (m[1] ? Number(m[1]) : 1);
  if (!(value > 0) || value > 1_000_000) return null;
  return { value: Math.round(value * 1000) / 1000, unit };
}

export function parsePackSize(v: Value): Value {
  return mapScalar(v, packSizeOf);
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
 * order). A header row naming "per 100g/mL" and "per serve" sets the column order;
 * without one, a 3-column table is assumed to be label, per serve, per 100 (the FSANZ
 * layout) and a 2-column table label, per 100. Returns null if no nutrient is found.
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
    const c100 = per100Col ?? (cells.length >= 3 ? 2 : 1);
    const cServe = serveCol ?? (cells.length >= 3 ? 1 : null);
    const a = amount(key, label, cells[c100]);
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

export const POST: Record<PostProcessor, (v: Value) => Value> = {
  trim,
  number,
  splitLines,
  splitComma,
  lowercase,
  stripHtml,
  parseNutritionTable,
  parsePackSize,
};
