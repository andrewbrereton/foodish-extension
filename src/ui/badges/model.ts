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
  /** The one neutral line shown on hover and focus, e.g. "NOVA 4 · 2 additives at level 2". */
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

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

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
  if (nova.group === null) return model('grey', 'Processing level unknown');

  const parts = [`NOVA ${nova.group}`];
  const [hit] = hits;
  if (hits.length === 1 && hit) {
    const what = hit.name === hit.ins ? `Additive ${hit.ins}` : `${hit.name} (${hit.ins})`;
    parts.push(`${what} on your watch-list`);
  } else if (hits.length > 1) {
    parts.push(`${hits.length} additives on your watch-list`);
  }
  // Additives at or above the lower of the two thresholds, highest level first.
  const floor = Math.min(settings.amberLevel, settings.redLevel);
  const counts = new Map<number, number>();
  for (const a of additives) {
    if (a.level !== null && a.level >= floor) counts.set(a.level, (counts.get(a.level) ?? 0) + 1);
  }
  for (const level of [...counts.keys()].sort((a, b) => b - a)) {
    parts.push(`${plural(counts.get(level) ?? 0, 'additive', 'additives')} at level ${level}`);
  }
  return model(colour.colour, parts.join(' · '));
}
