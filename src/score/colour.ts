// Colour rules: NOVA group + additive evidence levels + watch-list → one colour
// with a text label. Defaults and order follow docs/methodology.md ("Default
// colours"): red over amber over green; unknown is grey and never green.
// Nutrition does not affect the colour.

import type { IngredientsParse, IngredientToken } from '@/src/parse';
import type { NovaResult } from './nova';
import { insKey, type ScoreSettings } from './settings';

export type Colour = 'green' | 'amber' | 'red' | 'grey';

/** One additive found in the list. `level` is null when additives.yaml has no entry. */
export interface FoundAdditive {
  ins: string;
  /** Display name: the evidence entry's primary name, else the text as printed. */
  name: string;
  level: 0 | 1 | 2 | 3 | null;
}

export interface ColourInput {
  nova: Pick<NovaResult, 'group'>;
  additives: readonly FoundAdditive[];
  watchlistHits: readonly FoundAdditive[];
}

export interface ColourReason {
  kind: 'watchlist' | 'additive' | 'nova' | 'unknown' | 'note';
  text: string;
  ins?: string;
}

export interface ColourResult {
  colour: Colour;
  /**
   * Short neutral text shown with the colour (colour never carries meaning alone): the reason
   * for the colour, e.g. "2 additives at level 2", "On your watch-list", "Ingredients unknown",
   * "No flagged additives". It never repeats the NOVA group, which is shown next to it.
   */
  label: string;
  reasons: ColourReason[];
}

export function colourFor(input: ColourInput, settings: ScoreSettings): ColourResult {
  const { nova, additives, watchlistHits } = input;

  // Unknown is grey, always: a watch-list can only be checked against a list we
  // could read (an image-only product may still carry parsed text).
  if (nova.group === null) {
    const reasons: ColourReason[] = [
      { kind: 'unknown', text: 'Ingredient list unavailable or unreadable' },
    ];
    if (settings.watchlist.length > 0) {
      reasons.push({ kind: 'note', text: 'Watch-list could not be checked' });
    }
    return { colour: 'grey', label: 'Ingredients unknown', reasons };
  }

  // A watch-list additive found in a parsed list is red, whatever else is known.
  if (watchlistHits.length > 0) {
    const reasons: ColourReason[] = watchlistHits.map((a) => ({
      kind: 'watchlist',
      text: `On your watch-list: ${additiveLabel(a)}`,
      ins: a.ins,
    }));
    const label =
      watchlistHits.length === 1
        ? 'On your watch-list'
        : `${watchlistHits.length} additives on your watch-list`;
    return { colour: 'red', label, reasons: [...reasons, ...levelReasons()] };
  }

  const red = additives.filter((a) => a.level !== null && a.level >= settings.redLevel);
  if (red.length > 0) {
    return {
      colour: 'red',
      label: levelCounts(red),
      reasons: levelReasons(),
    };
  }

  const amber = additives.filter((a) => a.level !== null && a.level >= settings.amberLevel);
  const novaAmber = nova.group === 4 && settings.nova4IsAmber;
  if (novaAmber || amber.length > 0) {
    const reasons: ColourReason[] = [];
    if (novaAmber) reasons.push({ kind: 'nova', text: 'NOVA 4 (ultra-processed)' });
    reasons.push(...levelReasons());
    return {
      colour: 'amber',
      label: amber.length > 0 ? levelCounts(amber) : NO_FLAGGED,
      reasons,
    };
  }

  return {
    colour: 'green',
    label: NO_FLAGGED,
    reasons: [{ kind: 'nova', text: `NOVA ${nova.group}` }],
  };

  /** Additives at or above the amber threshold, highest level first. */
  function levelReasons(): ColourReason[] {
    return additives
      .filter(
        (a) => a.level !== null && a.level >= Math.min(settings.amberLevel, settings.redLevel),
      )
      .sort((a, b) => (b.level ?? 0) - (a.level ?? 0))
      .map((a) => ({
        kind: 'additive',
        text: `${additiveLabel(a)}: evidence level ${a.level}`,
        ins: a.ins,
      }));
  }
}

function additiveLabel(a: FoundAdditive): string {
  return a.name === a.ins ? a.ins : `${a.name} (${a.ins})`;
}

const NO_FLAGGED = 'No flagged additives';

/** "2 additives at level 2", or "1 additive at level 3, 2 at level 2": highest level first. */
function levelCounts(list: readonly FoundAdditive[]): string {
  const counts = new Map<number, number>();
  for (const a of list) if (a.level !== null) counts.set(a.level, (counts.get(a.level) ?? 0) + 1);
  return [...counts.entries()]
    .sort(([a], [b]) => b - a)
    .map(([level, n], i) => {
      const what = i === 0 ? ` ${n === 1 ? 'additive' : 'additives'}` : '';
      return `${n}${what} at level ${level}`;
    })
    .join(', ');
}

// ── Helpers: build the colour input from a parse ────────────────────────────

/** Every additive resolved to an INS number in the list, de-duplicated, in label order. */
export function additivesIn(parsed: IngredientsParse): FoundAdditive[] {
  if (parsed.status !== 'parsed') return [];
  const out = new Map<string, FoundAdditive>();
  const walk = (tokens: readonly IngredientToken[]) => {
    for (const t of tokens) {
      const a = t.additive;
      if (a && !out.has(a.ins)) {
        out.set(a.ins, {
          ins: a.ins,
          name: a.entry?.names[0] ?? t.text,
          level: a.entry?.evidence_level ?? null,
        });
      }
      if (t.children) walk(t.children);
    }
  };
  walk(parsed.ingredients);
  return [...out.values()];
}

/** The additives that are on the watch-list (INS numbers, compared as lookup keys). */
export function watchlistHits(
  additives: readonly FoundAdditive[],
  watchlist: readonly string[],
): FoundAdditive[] {
  const keys = new Set(watchlist.map(insKey));
  return additives.filter((a) => keys.has(insKey(a.ins)));
}
