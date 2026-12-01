/**
 * Product panel model: the page's extracted fields plus the local snapshot record → what the
 * panel shows. Pure, so it can be tested without a DOM or the extension runtime.
 *
 * The page's freshly extracted data is what the panel displays (non-negotiable 4: read what
 * the user sees). The snapshot record only supplies the data-status line. A field the page
 * didn't yield is shown as unknown, never filled in or guessed.
 */
import type { Nutrition, Quantity, SnapshotRecord } from '@/src/contract';
import type { FieldValues } from '@/src/extract';
import { type IngredientsParse, type IngredientToken, parseIngredients } from '@/src/parse';
import {
  additivesIn,
  type ColourResult,
  classifyNova,
  colourFor,
  type FoundAdditive,
  type NovaResult,
  type ScoreSettings,
  watchlistHits,
} from '@/src/score';

/** The snapshot lookup's outcome: a record, not found (null), or the store couldn't answer. */
export type RecordLookup = SnapshotRecord | null | 'unavailable';

export type DataStatus =
  | { kind: 'confirmed'; confirmedAt: string }
  | { kind: 'pending'; confirmedAt: string | null }
  | { kind: 'unconfirmed' }
  | { kind: 'missing' }
  | { kind: 'unavailable' };

export type IngredientsView =
  | { kind: 'missing' }
  | { kind: 'unparsed'; raw: string }
  | { kind: 'parsed'; tokens: IngredientToken[] };

export interface PanelModel {
  name: string | null;
  nova: NovaResult;
  colour: ColourResult;
  status: DataStatus;
  ingredients: IngredientsView;
  /** Watch-list additives found in the list, in label order. */
  watchlist: FoundAdditive[];
  /** The user has a watch-list but the ingredient list couldn't be read. */
  watchlistUnchecked: boolean;
  /**
   * Additives with an INS number but no evidence entry yet, in label order. They don't affect
   * the colour (docs/methodology.md), so the panel says they are not yet assessed.
   */
  unassessed: FoundAdditive[];
  nutrition: Nutrition | null;
  servingSize: Quantity | null;
  hsr: number | null;
}

export function dataStatus(record: RecordLookup): DataStatus {
  if (record === 'unavailable') return { kind: 'unavailable' };
  if (record === null) return { kind: 'missing' };
  switch (record.status) {
    case 'confirmed':
      return record.confirmedAt
        ? { kind: 'confirmed', confirmedAt: record.confirmedAt }
        : { kind: 'unconfirmed' };
    case 'pending':
      return { kind: 'pending', confirmedAt: record.confirmedAt };
    default:
      return { kind: 'unconfirmed' };
  }
}

export function buildPanelModel(
  fields: FieldValues,
  record: RecordLookup,
  settings: ScoreSettings,
): PanelModel {
  const raw = fields.ingredients ?? null;
  const parsed: IngredientsParse = parseIngredients(raw);
  const nova = classifyNova(parsed, {
    ingredientsIsImage: false,
    categoryPath: fields.categoryPath,
  });
  const additives = additivesIn(parsed);
  const hits = watchlistHits(additives, settings.watchlist);
  const colour = colourFor({ nova, additives, watchlistHits: hits }, settings);

  let ingredients: IngredientsView;
  if (parsed.status === 'parsed') ingredients = { kind: 'parsed', tokens: parsed.ingredients };
  else if (raw && raw.trim() !== '') ingredients = { kind: 'unparsed', raw };
  else ingredients = { kind: 'missing' };

  return {
    name: fields.name ?? null,
    nova,
    colour,
    status: dataStatus(record),
    ingredients,
    watchlist: hits,
    watchlistUnchecked: settings.watchlist.length > 0 && parsed.status !== 'parsed',
    unassessed: additives.filter((a) => a.level === null),
    nutrition: fields.nutrition ?? null,
    servingSize: fields.servingSize ?? null,
    hsr: fields.hsr ?? null,
  };
}
