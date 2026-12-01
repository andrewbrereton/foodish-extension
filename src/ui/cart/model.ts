/**
 * Cart summary model: extracted cart lines + snapshot lookups → CartLine[] → CartMetrics.
 * Pure, so it can be tested without a DOM or the extension runtime.
 */
import type { ItemResult } from '@/src/extract';
import {
  type CartLine,
  type CartMetrics,
  cartMetrics,
  type PriceIs,
  type ScoreSettings,
  watchlistHits,
} from '@/src/score';
import { type ScoredRecord, scoreRecord } from '@/src/ui/badges/model';
import type { RecordLookup } from '@/src/ui/panel/model';

export interface CartSummaryModel {
  metrics: CartMetrics;
  /** Whether spend figures can be shown (the rules confirm what the line price means). */
  priceIs: PriceIs | null;
  /** Lines with no quantity (unavailable or out of stock): not part of this shop. */
  skippedCount: number;
  /** Whether the user has a watch-list (otherwise the watch-list line is left out). */
  hasWatchlist: boolean;
}

/** Label for a watch-list hit: "Tartrazine (102)", or "Additive 102" if the name is the number. */
function hitLabel(a: { ins: string; name: string }): string {
  return a.name === a.ins ? `Additive ${a.ins}` : `${a.name} (${a.ins})`;
}

/**
 * One CartLine per extracted cart line that has a quantity. `lookups` maps SKU → lookup
 * result; `score` caches scoreRecord per record version.
 */
export function cartLines(
  items: readonly Pick<ItemResult, 'fields' | 'approximate'>[],
  lookups: ReadonlyMap<string, RecordLookup>,
  settings: ScoreSettings,
  score: (record: Exclude<RecordLookup, null | 'unavailable'>) => ScoredRecord = scoreRecord,
): { lines: CartLine[]; skipped: number } {
  const lines: CartLine[] = [];
  let skipped = 0;
  items.forEach((item, i) => {
    const { fields } = item;
    if (fields.quantity === undefined || fields.quantity <= 0) {
      skipped++;
      return;
    }
    const lookup: RecordLookup = fields.sku ? (lookups.get(fields.sku) ?? null) : null;
    const found = lookup !== null && lookup !== 'unavailable' ? lookup : null;
    const scored = found ? score(found) : null;
    const linePack = fields.packSize ?? null;
    lines.push({
      key: fields.sku ?? `line-${i}`,
      name: fields.name ?? found?.name ?? 'Unnamed item',
      quantity: fields.quantity,
      price: fields.price ?? null,
      // The size the cart shows, else the snapshot's.
      packSize: linePack ?? found?.packSize ?? null,
      packSizeApproximate: linePack !== null && (item.approximate ?? []).includes('packSize'),
      record: lookup === 'unavailable' ? 'unavailable' : found ? 'found' : 'missing',
      nova: scored?.nova.group ?? null,
      per100: found?.nutrition.per100 ?? null,
      watchlistHits: scored
        ? watchlistHits(scored.additives, settings.watchlist).map(hitLabel)
        : [],
    });
  });
  return { lines, skipped };
}

export function buildCartSummary(
  items: readonly Pick<ItemResult, 'fields' | 'approximate'>[],
  lookups: ReadonlyMap<string, RecordLookup>,
  settings: ScoreSettings,
  priceIs: PriceIs | null,
  score?: (record: Exclude<RecordLookup, null | 'unavailable'>) => ScoredRecord,
): CartSummaryModel {
  const { lines, skipped } = cartLines(items, lookups, settings, score);
  return {
    metrics: cartMetrics(lines, priceIs),
    priceIs,
    skippedCount: skipped,
    hasWatchlist: settings.watchlist.length > 0,
  };
}
