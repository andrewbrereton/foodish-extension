/**
 * Cart summary metrics (docs/methodology.md, "Cart summary"). Pure: every line arrives already
 * scored, so this module only does arithmetic. Nothing here reads the page, the store or the
 * network; the summary is computed on the device and never leaves it (AGENTS.md
 * non-negotiable 1).
 *
 * Headline = Σ(kJ/100 × pack size in 100 g or 100 mL units × quantity) over NOVA 4 lines
 *          ÷ the same over every line whose data is known.
 *
 * A line is "known" only if it is in the snapshot, its NOVA group is known, and its energy
 * per 100 and its pack size (in g or mL, not "each") are known. Every other line is left out
 * of the percentages and reported as unknown, with the reason. Unknown is never folded into
 * a figure (non-negotiable 2).
 */
import type { Nutrients, Quantity } from '@/src/contract';
import type { NovaGroup } from './nova';

export type PriceIs = 'unit' | 'line';

export interface CartLine {
  /** Stable key for the line (the SKU, or a placeholder when the SKU couldn't be read). */
  key: string;
  name: string;
  quantity: number;
  /** The price the cart shows for the line, or null if none was read. */
  price: number | null;
  packSize: Quantity | null;
  /** The pack size is approximate on the page ("approx. 170g"). */
  packSizeApproximate: boolean;
  /** 'missing': not in the snapshot. 'unavailable': the local store couldn't answer. */
  record: 'found' | 'missing' | 'unavailable';
  nova: NovaGroup | null;
  /** Nutrients per 100 g or 100 mL, from the snapshot record. */
  per100: Nutrients | null;
  /** Additives on the user's watch-list found in this product, as display labels. */
  watchlistHits: string[];
}

export type UnknownReason =
  | 'not-in-snapshot'
  | 'data-unavailable'
  | 'nova-unknown'
  | 'pack-size-unknown'
  | 'energy-unknown';

export interface UnknownLine {
  key: string;
  name: string;
  reason: UnknownReason;
}

export interface Driver {
  key: string;
  name: string;
  /** Energy of this line (all units of it), kJ. */
  kj: number;
  /** This line's share of the known energy, 0–1. */
  share: number;
}

export interface NutrientTotal {
  grams: number;
  /** Lines that contributed (pack size and this nutrient known). */
  lines: number;
}

export interface CartMetrics {
  /** Lines in the summary (lines without a quantity are skipped before this). */
  lineCount: number;
  /** Lines with known data, counted in the percentages. */
  knownCount: number;
  /**
   * Whether enough lines have known data for the headline to show a percentage: at least
   * MIN_KNOWN_LINE_SHARE of the lines. Below that the share is still computed, but a precise
   * figure over a minority of the shop would mislead.
   */
  enoughData: boolean;
  energy: {
    upfKj: number;
    knownKj: number;
    /** NOVA 4 share of the known energy, 0–1; null when no line has known energy. */
    share: number | null;
  };
  /** null when the price kind is unconfirmed or a line has no price. */
  spend: {
    total: number;
    known: number;
    upf: number;
    /** NOVA 4 share of the known lines' spend, 0–1; null when that spend is 0. */
    upfShare: number | null;
    /** Unknown lines' share of all spend, 0–1; null when spend is 0. */
    unknownShare: number | null;
  } | null;
  nutrients: { proteinG: NutrientTotal; dietaryFibreG: NutrientTotal; sugarsG: NutrientTotal };
  /** Lines with at least one watch-list additive, and the distinct labels found. */
  watchlist: { lines: number; labels: string[] };
  unknown: UnknownLine[];
  /** Up to 5 NOVA 4 lines with the largest energy, largest first. */
  drivers: Driver[];
  /** Known lines whose pack size is approximate. */
  approximateCount: number;
}

export const MAX_DRIVERS = 5;

/** The headline needs at least this share of the lines to have known data. */
export const MIN_KNOWN_LINE_SHARE = 0.5;

/** A pack size in 100 g or 100 mL units; null for "each" (a count, not an amount). */
export function hundreds(q: Quantity | null): number | null {
  if (!q) return null;
  switch (q.unit) {
    case 'g':
    case 'mL':
      return q.value / 100;
    case 'kg':
    case 'L':
      return q.value * 10;
    case 'each':
      return null;
  }
}

function unknownReason(line: CartLine): UnknownReason | null {
  if (line.record === 'unavailable') return 'data-unavailable';
  if (line.record === 'missing') return 'not-in-snapshot';
  if (line.nova === null) return 'nova-unknown';
  if (hundreds(line.packSize) === null) return 'pack-size-unknown';
  const kj = line.per100?.energyKj;
  if (kj === null || kj === undefined) return 'energy-unknown';
  return null;
}

/** The money a line costs: the price × quantity for unit prices, the price for line totals. */
export function lineSpend(line: CartLine, priceIs: PriceIs): number | null {
  if (line.price === null) return null;
  return priceIs === 'unit' ? line.price * line.quantity : line.price;
}

const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null);

export function cartMetrics(lines: readonly CartLine[], priceIs: PriceIs | null): CartMetrics {
  let upfKj = 0;
  let knownKj = 0;
  let approximateCount = 0;
  const unknown: UnknownLine[] = [];
  const known = new Set<CartLine>();
  const upf: Driver[] = [];

  for (const line of lines) {
    const reason = unknownReason(line);
    if (reason) {
      unknown.push({ key: line.key, name: line.name, reason });
      continue;
    }
    known.add(line);
    // Both non-null: checked by unknownReason.
    const kj = (line.per100?.energyKj ?? 0) * (hundreds(line.packSize) ?? 0) * line.quantity;
    knownKj += kj;
    if (line.packSizeApproximate) approximateCount++;
    if (line.nova === 4) {
      upfKj += kj;
      upf.push({ key: line.key, name: line.name, kj, share: 0 });
    }
  }

  const drivers = upf
    .sort((a, b) => b.kj - a.kj)
    .slice(0, MAX_DRIVERS)
    .map((d) => ({ ...d, share: knownKj > 0 ? d.kj / knownKj : 0 }));

  let spend: CartMetrics['spend'] = null;
  if (priceIs !== null && lines.every((l) => l.price !== null)) {
    let total = 0;
    let knownSpend = 0;
    let upfSpend = 0;
    for (const line of lines) {
      const s = lineSpend(line, priceIs) ?? 0;
      total += s;
      if (known.has(line)) {
        knownSpend += s;
        if (line.nova === 4) upfSpend += s;
      }
    }
    spend = {
      total,
      known: knownSpend,
      upf: upfSpend,
      upfShare: ratio(upfSpend, knownSpend),
      unknownShare: ratio(total - knownSpend, total),
    };
  }

  const nutrient = (key: 'proteinG' | 'dietaryFibreG' | 'sugarsG'): NutrientTotal => {
    let grams = 0;
    let count = 0;
    for (const line of lines) {
      if (line.record !== 'found') continue;
      const size = hundreds(line.packSize);
      const per100 = line.per100?.[key];
      if (size === null || per100 === null || per100 === undefined) continue;
      grams += per100 * size * line.quantity;
      count++;
    }
    return { grams, lines: count };
  };

  const labels = new Set<string>();
  let watchLines = 0;
  for (const line of lines) {
    if (line.watchlistHits.length === 0) continue;
    watchLines++;
    for (const l of line.watchlistHits) labels.add(l);
  }

  return {
    lineCount: lines.length,
    knownCount: known.size,
    enoughData: lines.length > 0 && known.size >= MIN_KNOWN_LINE_SHARE * lines.length,
    energy: { upfKj, knownKj, share: ratio(upfKj, knownKj) },
    spend,
    nutrients: {
      proteinG: nutrient('proteinG'),
      dietaryFibreG: nutrient('dietaryFibreG'),
      sugarsG: nutrient('sugarsG'),
    },
    watchlist: { lines: watchLines, labels: [...labels] },
    unknown,
    drivers,
    approximateCount,
  };
}
