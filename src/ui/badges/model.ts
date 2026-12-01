/**
 * Tile badge model: one snapshot record (or none) → what a list-page badge shows. Pure, so it
 * can be tested without a DOM or the extension runtime.
 *
 * A list tile has no ingredients of its own, so the badge scores the snapshot record: its raw
 * ingredient text goes through the same parser, NOVA classifier and colour rules as the
 * product panel. A SnapshotRecord carries everything colourFor needs (ingredientsRaw,
 * ingredientsIsImage, categoryPath), so the record format is unchanged.
 */
import type { SnapshotRecord } from '@/src/contract';
import { parseIngredients } from '@/src/parse';
import {
  additivesIn,
  type Colour,
  classifyNova,
  colourFor,
  type FoundAdditive,
  type NovaResult,
  type ScoreSettings,
  watchlistHits,
} from '@/src/score';
import type { RecordLookup } from '@/src/ui/panel/model';

/** A colour, or `missing`: the product isn't in the snapshot (a hollow ring). */
export type BadgeState = Colour | 'missing';

export interface BadgeModel {
  state: BadgeState;
  /**
   * The one neutral line shown on hover and focus: the NOVA group and the colour's reason, the
   * same label as the panel's colour chip, e.g. "NOVA 4 · 2 additives at level 2".
   */
  line: string;
  /** Accessible name for the focusable badge. */
  ariaLabel: string;
}

/** Settings-independent part of scoring a record: parse once per record version. */
export interface ScoredRecord {
  nova: NovaResult;
  additives: FoundAdditive[];
}

export function scoreRecord(record: SnapshotRecord): ScoredRecord {
  const parsed = parseIngredients(record.ingredientsRaw);
  const nova = classifyNova(parsed, {
    ingredientsIsImage: record.ingredientsIsImage,
    categoryPath: record.categoryPath,
  });
  return { nova, additives: additivesIn(parsed) };
}

const STATE_WORDS: Record<BadgeState, string> = {
  green: 'green',
  amber: 'amber',
  red: 'red',
  grey: 'grey',
  missing: 'not rated',
};

function model(state: BadgeState, line: string): BadgeModel {
  return { state, line, ariaLabel: `Foodish, ${STATE_WORDS[state]}: ${line}` };
}

/** The badge for a lookup outcome. `scored` is scoreRecord(record), passed in when cached. */
export function badgeModel(
  lookup: RecordLookup,
  settings: ScoreSettings,
  scored?: ScoredRecord,
): BadgeModel {
  if (lookup === null) return model('missing', 'Not yet in Foodish');
  if (lookup === 'unavailable') return model('grey', 'Foodish data unavailable');

  const { nova, additives } = scored ?? scoreRecord(lookup);
  const hits = watchlistHits(additives, settings.watchlist);
  const colour = colourFor({ nova, additives, watchlistHits: hits }, settings);
  // The colour's reason is the same label as the product panel's colour chip, so the two match.
  if (nova.group === null) return model('grey', colour.label);
  return model(colour.colour, `NOVA ${nova.group} · ${colour.label}`);
}
