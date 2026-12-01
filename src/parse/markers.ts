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
//
// Status (#31): only accepted markers count. `proposed` (awaiting a decision) and
// `not_adopted` (decided against, kept for reference) are matched so the parser
// can report them, but never set a NOVA group. A `not_markers` entry with a
// `nova_group` (golden syrup, gelatine) is an ordinary ingredient of that group.

import type { z } from 'zod';
import markersData from '@/data/nova-markers.yaml';
import { normaliseName } from '@/src/evidence/normalise';
import type { NovaMarkersFileSchema } from '@/src/score/nova-markers-schema';

type MarkersFile = z.infer<typeof NovaMarkersFileSchema>;

/** `accepted` when the YAML has no `status`. Only accepted markers count (#31). */
export type MarkerStatus = 'accepted' | 'proposed' | 'not_adopted';

export interface MarkerRef {
  id: string;
  group: 2 | 3 | 4;
  status: MarkerStatus;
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
        status: m.status ?? 'accepted',
        kind: m.kind,
      };
      for (const t of m.terms) {
        const key = normaliseName(t);
        if (!terms.has(key)) terms.set(key, ref);
      }
      for (const n of m.ins ?? []) if (!ins.has(n)) ins.set(n, ref);
    }
  }
  // Decided not-markers override marker terms: they exist to stop false matches.
  // Proposed ones (#31) don't block anything yet. One with a `nova_group` is an
  // ordinary ingredient of that group (golden syrup is used like sugar).
  for (const m of file.not_markers) {
    if (m.status === 'proposed') continue;
    const ref: TermRef = m.nova_group
      ? { id: m.id, group: m.nova_group, status: 'accepted', kind: 'ingredient' }
      : null;
    for (const t of m.terms) terms.set(normaliseName(t), ref);
  }
  return { terms, ins };
}

type MarkerIndex = ReturnType<typeof buildMarkerIndex>;

const index = buildMarkerIndex(markersData as MarkersFile);

/**
 * Every NOVA marker a token indicates: the one its INS number names, then the one its
 * text names, without duplicates. Both are returned so an uncounted marker matched by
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
