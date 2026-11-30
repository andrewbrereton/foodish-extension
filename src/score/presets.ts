// Watch-list presets from data/presets.yaml (parsed at build time, checked by
// `pnpm validate:data` and tests/score/presets.test.ts). A preset only adds codes to the
// watch-list; nothing is applied by default.

import presetsData from '@/data/presets.yaml';
import { type AdditiveEntry, additives } from '@/src/evidence';
import type { PresetsFile } from './presets-schema';
import { insKey } from './settings';

export interface WatchlistPreset {
  id: string;
  name: string;
  description: string;
  /** Every INS number the preset adds: its listed codes, then its class members. */
  codes: string[];
}

/** Resolve presets against the evidence entries (class members are added after the codes). */
export function resolvePresets(
  file: PresetsFile,
  entries: readonly AdditiveEntry[],
): WatchlistPreset[] {
  return file.presets.map((p) => {
    const cls = p.class;
    const fromClass = cls ? entries.filter((e) => e.class.includes(cls)) : [];
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      codes: mergeCodes(
        p.codes ?? [],
        fromClass.map((e) => e.ins),
      ),
    };
  });
}

/** `list` with each code in `add` appended unless an equal code (by insKey) is already there. */
export function mergeCodes(list: readonly string[], add: readonly string[]): string[] {
  const out = [...list];
  const keys = new Set(list.map(insKey));
  for (const code of add) {
    const key = insKey(code);
    if (keys.has(key)) continue;
    keys.add(key);
    out.push(code);
  }
  return out;
}

export const presets: readonly WatchlistPreset[] = resolvePresets(
  presetsData as PresetsFile,
  additives,
);
