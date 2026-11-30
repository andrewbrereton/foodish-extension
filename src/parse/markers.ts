// NOVA marker lookup over data/nova-markers.yaml. The YAML is parsed at build
// time and schema-checked by `pnpm validate:data` and its own test, so it is not
// re-validated here.
//
// Matching: a token's text is normalised like additive names (lower case,
// punctuation to spaces) and matched whole against the marker terms, with and
// without a trailing plural "s". Additive-class markers also match as a suffix
// ("Natural Vanilla Flavour" → flavour, "Canola Lecithin" → emulsifier);
// ingredient markers never do ("Peanut Butter" is not butter). An accepted
// `not_markers` term blocks both. A resolved INS number matches a marker's `ins`
// list too; both the number match and the text match are reported.

import type { z } from 'zod';
import markersData from '@/data/nova-markers.yaml';
import { normaliseName } from '@/src/evidence/normalise';
import type { NovaMarkersFileSchema } from '@/src/score/nova-markers-schema';

type MarkersFile = z.infer<typeof NovaMarkersFileSchema>;

export interface MarkerRef {
  id: string;
  group: 2 | 3 | 4;
  /** `status: proposed` in the YAML: shown for information, not a marker yet (#31). */
  proposed: boolean;
  kind: 'additive_class' | 'ingredient';
}

/** `null` = listed under not_markers: a deliberate non-match. */
type TermRef = MarkerRef | null;

export function buildMarkerIndex(file: MarkersFile): {
  terms: Map<string, TermRef>;
  ins: Map<string, MarkerRef>;
} {
  const terms = new Map<string, TermRef>();
  const ins = new Map<string, MarkerRef>();
  const sections = [
    file.nova4_additive_classes,
    file.nova4_ingredients,
    file.nova2_culinary_ingredients,
    file.nova3_hints,
  ];
  for (const section of sections) {
    for (const m of section) {
      const ref: MarkerRef = {
        id: m.id,
        group: m.nova_group,
        proposed: m.status === 'proposed',
        kind: m.kind,
      };
      for (const t of m.terms) {
        const key = normaliseName(t);
        if (!terms.has(key)) terms.set(key, ref);
      }
      for (const n of m.ins ?? []) if (!ins.has(n)) ins.set(n, ref);
    }
  }
  // Accepted not-markers override marker terms: they exist to stop false matches.
  // Proposed ones (#31) don't block anything yet.
  for (const m of file.not_markers) {
    if (m.status !== 'proposed') for (const t of m.terms) terms.set(normaliseName(t), null);
  }
  return { terms, ins };
}

type MarkerIndex = ReturnType<typeof buildMarkerIndex>;

const index = buildMarkerIndex(markersData as MarkersFile);

/**
 * Every NOVA marker a token indicates: the one its INS number names, then the one its
 * text names, without duplicates. Both are returned so a proposed marker matched by
 * number can't hide an accepted marker matched by text (or the reverse).
 */
export function matchMarkers(text: string, ins?: string, idx: MarkerIndex = index): MarkerRef[] {
  const out: MarkerRef[] = [];
  const byIns = ins ? idx.ins.get(ins) : undefined;
  if (byIns) out.push(byIns);
  const byText = matchText(text, idx);
  if (byText && byText.id !== byIns?.id) out.push(byText);
  return out;
}

function matchText(text: string, idx: MarkerIndex): MarkerRef | undefined {
  const name = normaliseName(text);
  if (!name) return undefined;
  for (const key of variants(name)) {
    if (idx.terms.has(key)) return idx.terms.get(key) ?? undefined;
  }
  const words = name.split(' ');
  for (let k = 1; k < words.length; k++) {
    for (const key of variants(words.slice(k).join(' '))) {
      if (!idx.terms.has(key)) continue;
      const ref = idx.terms.get(key);
      if (ref === null) return undefined;
      if (ref?.kind === 'additive_class') return ref;
    }
  }
  return undefined;
}

function variants(name: string): string[] {
  return name.endsWith('s') ? [name, name.slice(0, -1)] : [name];
}
