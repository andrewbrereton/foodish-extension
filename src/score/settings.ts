// Scoring settings: colour thresholds and the watch-list. Defaults follow
// AGENTS.md and docs/methodology.md ("Default colours"). The popup (#22) edits
// these and stores them on the device only; they never leave it.

import { z } from 'zod';
import { normaliseCode } from '@/src/evidence/normalise';

export const SETTINGS_VERSION = 1;

const EvidenceLevel = z.union([z.literal(1), z.literal(2), z.literal(3)]);

export const ScoreSettingsSchema = z
  .object({
    version: z.literal(SETTINGS_VERSION),
    /** An additive at this evidence level or higher makes the product amber. */
    amberLevel: EvidenceLevel,
    /** An additive at this evidence level or higher makes the product red. */
    redLevel: EvidenceLevel,
    /** NOVA 4 alone makes the product amber. Off: NOVA 4 with no flagged additive is green. */
    nova4IsAmber: z.boolean(),
    /** INS numbers on the user's watch-list ("102", "E211" and "211" all work). A hit is red. */
    watchlist: z.array(z.string().trim().min(1)),
  })
  .strict();

export type ScoreSettings = z.infer<typeof ScoreSettingsSchema>;

export const DEFAULT_SETTINGS: Readonly<ScoreSettings> = Object.freeze({
  version: SETTINGS_VERSION,
  amberLevel: 2,
  redLevel: 3,
  nova4IsAmber: true,
  watchlist: [],
});

/** Defaults with overrides applied. */
export function withDefaults(overrides: Partial<ScoreSettings> = {}): ScoreSettings {
  return { ...DEFAULT_SETTINGS, watchlist: [...DEFAULT_SETTINGS.watchlist], ...overrides };
}

/** Lookup key for an INS number, so "E102", "INS 102" and "102" compare equal. */
export function insKey(code: string): string {
  return normaliseCode(code) ?? code.trim().toLowerCase();
}
