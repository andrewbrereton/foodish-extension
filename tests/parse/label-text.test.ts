import { describe, expect, it } from 'vitest';
import fortificants from '@/data/fortificants.yaml';
import preambles from '@/data/preambles.yaml';
import { lookup } from '@/src/evidence';
import { isFortificant, isFortificantGroup, isPreamble } from '@/src/parse/label-text';
import { FortificantsFileSchema, PreamblesFileSchema } from '@/src/parse/label-text-schema';

const ff = fortificants as {
  fortificants: { id: string; terms: string[]; group_terms?: string[] }[];
};

describe('data/fortificants.yaml', () => {
  it('matches the schema', () => {
    const r = FortificantsFileSchema.safeParse(fortificants);
    expect(r.success ? [] : r.error.issues).toEqual([]);
  });

  it.each<[string, (f: typeof ff) => unknown]>([
    ['an upper-case term', (f) => withFirst(f, { terms: ['Thiamin'] })],
    ['punctuation in a term', (f) => withFirst(f, { terms: ['vitamin b-1'] })],
    ['a term listed twice', (f) => withFirst(f, { terms: ['niacin'] })],
    ['an entry with no terms', (f) => withFirst(f, { terms: [], group_terms: [] })],
    ['an unknown key', (f) => withFirst(f, { context: 'any' })],
  ])('rejects %s', (_label, mutate) => {
    expect(FortificantsFileSchema.safeParse(mutate(ff)).success).toBe(false);
  });

  it('never lists a name that is also an additive as a fortificant everywhere', () => {
    // Such a name ("riboflavin" is colour 101) belongs in group_terms, so it counts
    // only inside a "Vitamins (…)" or "Minerals (…)" list.
    const additives = ff.fortificants.flatMap((f) => f.terms).filter((t) => lookup(t));
    expect(additives).toEqual([]);
  });

  it('keeps the names the methodology mentions', () => {
    for (const t of ['thiamin', 'folic acid', 'potassium iodide', 'iron', 'zinc oxide'])
      expect(isFortificant(t, false), t).toBe(true);
    for (const t of ['riboflavin', 'calcium carbonate'])
      expect([isFortificant(t, false), isFortificant(t, true)], t).toEqual([false, true]);
  });
});

function withFirst(f: typeof ff, patch: Record<string, unknown>) {
  const [first, ...rest] = f.fortificants;
  return { ...f, fortificants: [{ ...first, ...patch }, ...rest] };
}

describe('data/preambles.yaml', () => {
  it('matches the schema', () => {
    const r = PreamblesFileSchema.safeParse(preambles);
    expect(r.success ? [] : r.error.issues).toEqual([]);
  });

  it('rejects a pattern-like or upper-case prefix', () => {
    const p = preambles as Record<string, unknown>;
    expect(PreamblesFileSchema.safeParse({ ...p, prefixes: ['made\\s+in'] }).success).toBe(false);
    expect(PreamblesFileSchema.safeParse({ ...p, prefixes: ['Made in'] }).success).toBe(false);
  });
});

describe('label text matching', () => {
  it.each<[string, boolean]>([
    ['Made in Australia from at least 90% Australian ingredients', true],
    ['MADE IN AUSTRALIA', true],
    ['Product of New Zealand', true],
    ['Packed in Australia from imported ingredients', true],
    ['Made-in Australia', true],
    ['Productive Grain Mix', false],
    ['Rolled Oats', false],
    ['Australian made', false],
  ])('isPreamble(%j) → %s', (text, expected) => {
    expect(isPreamble(text)).toBe(expected);
  });

  it.each<[string, boolean]>([
    ['Vitamins', true],
    ['MINERALS', true],
    ['Vitamins & Minerals', true],
    ['Mineral Salt', false],
    ['Vitamin C', false],
  ])('isFortificantGroup(%j) → %s', (text, expected) => {
    expect(isFortificantGroup(text)).toBe(expected);
  });
});
