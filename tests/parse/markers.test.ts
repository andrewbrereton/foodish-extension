import { describe, expect, it } from 'vitest';
import { buildMarkerIndex, matchMarkers } from '@/src/parse/markers';

const marker = (id: string, extra: Record<string, unknown>) => ({
  id,
  label: id,
  nova_group: 4 as const,
  kind: 'additive_class' as const,
  basis: 'extension' as const,
  sources: ['s'],
  terms: [id],
  ...extra,
});

// A proposed marker keyed by INS number, and an accepted one keyed by text.
const index = buildMarkerIndex({
  version: 1,
  status: 'draft',
  updated: '2026-12-01',
  reviewed_by: null,
  sources: { s: { citation: 'x', url: 'https://example.org' } },
  nova4_additive_classes: [
    marker('proposed_by_number', { status: 'proposed', terms: ['widget'], ins: ['999'] }),
    marker('accepted_by_text', { basis: 'nova_listed', terms: ['gadget'] }),
  ],
  nova4_ingredients: [],
  nova2_culinary_ingredients: [],
  nova3_hints: [],
  not_markers: [],
});

describe('matchMarkers (#39)', () => {
  it('reports a proposed number match and an accepted text match on the same token', () => {
    expect(matchMarkers('Gadget', '999', index).map((m) => [m.id, m.status])).toEqual([
      ['proposed_by_number', 'proposed'],
      ['accepted_by_text', 'accepted'],
    ]);
  });

  it('does not repeat a marker matched by both number and text', () => {
    expect(matchMarkers('Widget', '999', index).map((m) => m.id)).toEqual(['proposed_by_number']);
  });

  it('matches by text alone, and finds nothing for an unknown token', () => {
    expect(matchMarkers('Gadget', undefined, index).map((m) => m.id)).toEqual(['accepted_by_text']);
    expect(matchMarkers('Oats', '100', index)).toEqual([]);
  });

  it('the parser keeps the accepted marker and also lists the uncounted one', () => {
    // Real data: 1422 is an accepted thickener marker by number, and "Modified Starch"
    // is the not-adopted modified_starch marker by text (#31).
    expect(matchMarkers('Modified Starch', '1422').map((m) => [m.id, m.status])).toEqual([
      ['thickener', 'accepted'],
      ['modified_starch', 'not_adopted'],
    ]);
  });

  it('a decided not-marker with a group is an ordinary ingredient of that group (#31)', () => {
    expect(matchMarkers('Golden Syrup').map((m) => [m.id, m.group, m.status])).toEqual([
      ['golden_syrup', 2, 'accepted'],
    ]);
    expect(matchMarkers('Beef Gelatine').map((m) => [m.id, m.group])).toEqual([['gelatine', 2]]);
  });
});
