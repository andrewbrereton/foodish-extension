import { describe, expect, it } from 'vitest';
import data from '@/data/nova-markers.yaml';
import { NovaMarkersFileSchema } from './nova-markers-schema';

const file = data as Record<string, unknown> & {
  nova4_additive_classes: Record<string, unknown>[];
};
const withMarker = (patch: Record<string, unknown>) => {
  const [first, ...rest] = file.nova4_additive_classes;
  return { ...file, nova4_additive_classes: [{ ...first, ...patch }, ...rest] };
};

describe('data/nova-markers.yaml', () => {
  it('matches the schema', () => {
    const result = NovaMarkersFileSchema.safeParse(data);
    expect(result.success ? [] : result.error.issues).toEqual([]);
  });

  it.each<[string, Record<string, unknown>]>([
    ['a group that disagrees with its section', { nova_group: 3 }],
    ['an unknown source key', { sources: ['nope'] }],
    ['an upper-case term', { terms: ['Flavour'] }],
    ['an unknown key', { group: 4 }],
    ['a duplicate id', { id: 'antioxidant' }],
    ['a proposed nova_listed marker', { basis: 'nova_listed', status: 'proposed' }],
    ['a not-adopted nova_listed marker', { basis: 'nova_listed', status: 'not_adopted' }],
    ['a not-marker status on a marker', { basis: 'extension', status: 'not_a_marker' }],
    ['a bad INS number', { ins: ['E621'] }],
  ])('rejects %s', (_label, patch) => {
    expect(NovaMarkersFileSchema.safeParse(withMarker(patch)).success).toBe(false);
  });
});
