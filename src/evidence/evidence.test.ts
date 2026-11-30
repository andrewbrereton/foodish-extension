import { describe, expect, it } from 'vitest';
import additivesData from '@/data/additives.yaml';
import { buildIndex, lookup, lookupIn } from './index';
import { lookupKey, normaliseCode } from './normalise';
import {
  type AdditiveEntry,
  AdditiveEntrySchema,
  AdditivesFileSchema,
  crossEntryIssues,
} from './schema';

const valid = {
  ins: '322(i)',
  names: ['Lecithin'],
  aliases: ['E322', 'Soy lecithin'],
  class: ['emulsifier', 'antioxidant'],
  source: 'Soybeans or sunflower seeds.',
  function: 'Keeps oil and water mixed.',
  regulatory: {
    fsanz: { status: 'permitted', url: 'https://example.org/fsanz' },
    efsa: { status: 'permitted', date: '2017-04-12', url: 'https://example.org/efsa' },
    fda: { status: 'unknown' },
  },
  evidence_level: 0,
  summary: 'No concerns found.',
  citations: [
    { title: 'An opinion', year: 2017, url: 'https://example.org/op', type: 'regulatory' },
  ],
  reviewed_by: null,
  reviewed_at: null,
  updated_at: '2026-11-30',
};

type Patch = Record<string, unknown>;
const entry = (patch: Patch = {}) => ({ ...valid, ...patch });
const cite = (type: string) => ({ title: 'A study', year: 2020, doi: '10.1000/xyz', type });
const issues = (patch: Patch) => {
  const result = AdditiveEntrySchema.safeParse(entry(patch));
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

describe('AdditiveEntrySchema', () => {
  it('accepts a valid entry and defaults aliases', () => {
    expect(issues({})).toEqual([]);
    expect(AdditiveEntrySchema.parse(entry({ aliases: undefined })).aliases).toEqual([]);
  });

  it.each(['471', '322(i)', '150d', '472e', '160a(ii)', '1422'])('accepts ins %s', (ins) => {
    expect(issues({ ins })).toEqual([]);
  });

  it.each(['E471', '322i ', '47', '322(I)', '322 (i)', 'abc', '12345'])('rejects ins %j', (ins) => {
    expect(issues({ ins })).toHaveLength(1);
  });

  it.each<[string, Patch]>([
    ['an unknown class', { class: ['colour', 'flavour'] }],
    ['an empty class list', { class: [] }],
    ['no names', { names: [] }],
    ['a level outside 0–3', { evidence_level: 4 }],
    ['no citations', { citations: [] }],
    [
      'a citation with neither doi nor url',
      { citations: [{ title: 'x', year: 2020, type: 'trial' }] },
    ],
    ['a malformed doi', { citations: [{ ...cite('trial'), doi: 'doi:10.1/x' }] }],
    [
      'an http url',
      { citations: [{ title: 'x', year: 2020, url: 'http://example.org', type: 'review' }] },
    ],
    ['an unknown citation type', { citations: [cite('blog')] }],
    [
      'a regulator without a url',
      { regulatory: { ...valid.regulatory, fsanz: { status: 'permitted' } } },
    ],
    ['an unknown status', { regulatory: { ...valid.regulatory, fda: { status: 'banned' } } }],
    ['a bad date', { updated_at: '30/11/2026' }],
    ['an unknown key', { colour: 'red' }],
    ['reviewed_at without reviewed_by', { reviewed_at: '2026-11-30' }],
    ['a bad IARC group', { iarc: { group: '2C', note: 'x', url: 'https://example.org' } }],
    ['an 81-word summary', { summary: Array(81).fill('word').join(' ') }],
  ])('rejects %s', (_label, patch) => {
    expect(issues(patch).length).toBeGreaterThan(0);
  });

  it('accepts an 80-word summary', () => {
    expect(issues({ summary: Array(80).fill('word').join(' ') })).toEqual([]);
  });

  describe('citation strength', () => {
    it.each<[number, string[], boolean]>([
      [0, ['regulatory'], true],
      [1, ['regulatory'], false],
      [1, ['animal'], true],
      [1, ['in-vitro'], true],
      [1, ['cohort'], true],
      [2, ['animal', 'in-vitro', 'regulatory'], false],
      [2, ['cohort'], true],
      [2, ['review'], true],
      [2, ['meta-analysis'], true],
      [2, ['trial'], true],
      [3, ['cohort', 'meta-analysis', 'review'], false],
      [3, ['animal', 'trial'], true],
    ])('level %i with %j → valid: %s', (level, types, ok) => {
      const found = issues({ evidence_level: level, citations: types.map(cite) });
      expect(found.length === 0).toBe(ok);
      if (!ok) expect(found.join()).toMatch(/needs at least one citation/);
    });
  });
});

describe('cross-entry checks', () => {
  const e = (ins: string, names: string[], aliases: string[] = []) => ({ ins, names, aliases });

  it('passes distinct entries', () => {
    expect(crossEntryIssues([e('471', ['Mono- and diglycerides']), e('472e', ['DATEM'])])).toEqual(
      [],
    );
  });

  it('allows the same key twice within one entry', () => {
    expect(crossEntryIssues([e('466', ['Cellulose gum'], ['E466', 'cellulose  gum'])])).toEqual([]);
  });

  it.each<[string, ReturnType<typeof e>[], RegExp]>([
    ['duplicate ins', [e('471', ['A']), e('471', ['B'])], /duplicate ins "471"/],
    ['ins equal after normalisation', [e('322(i)', ['A']), e('322i', ['B'])], /duplicate ins/],
    [
      'a normalised alias clash',
      [e('100', ['A'], ['Curcumin']), e('101', ['B'], ['CURCUMIN'])],
      /also identifies additives\[0\]/,
    ],
    [
      'an alias naming another entry’s number',
      [e('471', ['A']), e('472', ['B'], ['E 471'])],
      /also identifies/,
    ],
    [
      'a later ins claimed by an earlier alias',
      [e('472', ['B'], ['E471']), e('471', ['A'])],
      /also identifies/,
    ],
    ['a name clash', [e('160a', ['Carotene']), e('160b', ['carotene'])], /also identifies/],
  ])('flags %s', (_label, entries, message) => {
    const found = crossEntryIssues(entries);
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toMatch(message);
  });

  it('reports cross-entry issues through AdditivesFileSchema', () => {
    const result = AdditivesFileSchema.safeParse({ additives: [entry(), entry()] });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['additives', 1, 'ins']);
  });
});

describe('data/additives.yaml', () => {
  it('matches the schema', () => {
    const result = AdditivesFileSchema.safeParse(additivesData);
    expect(result.success ? [] : result.error.issues).toEqual([]);
  });

  it('leaves every entry unreviewed until a human signs off', () => {
    const file = AdditivesFileSchema.parse(additivesData);
    for (const a of file.additives) {
      expect(a.reviewed_by, a.ins).toBeNull();
      expect(a.reviewed_at, a.ins).toBeNull();
    }
  });
});

describe('normalisation', () => {
  it.each([
    ['471', '471'],
    ['E471', '471'],
    ['e 471', '471'],
    ['E-471', '471'],
    ['INS 471', '471'],
    ['322(i)', '322i'],
    ['322 (i)', '322i'],
    ['322i', '322i'],
    ['E322(i)', '322i'],
    ['160a(ii)', '160aii'],
    ['160a ii', '160aii'],
    ['150d', '150d'],
    ['E150D', '150d'],
    ['lecithin', null],
    ['471, 472', null],
  ])('normaliseCode(%j) → %j', (input, expected) => {
    expect(normaliseCode(input)).toBe(expected);
  });

  it.each([
    ['colour (102)', '#102'],
    ['Colours (102)', '#102'],
    ['color 102', '#102'],
    ['Colour: 102', '#102'],
    ['Food Acid (330)', '#330'],
    ['Vegetable Gum (E466)', '#466'],
    ['Emulsifier (322(i))', '#322i'],
    ['Emulsifiers (Soy Lecithin)', 'n:soy lecithin'],
    ['Acidity Regulator (Malic Acid)', 'n:malic acid'],
    ['Anti-caking agent (551)', '#551'],
    ['  Cellulose   GUM ', 'n:cellulose gum'],
    ['Mono- and diglycerides', 'n:mono and diglycerides'],
  ])('lookupKey(%j) → %j', (input, expected) => {
    expect(lookupKey(input)).toBe(expected);
  });
});

describe('lookup', () => {
  it.each([
    ['466', '466'],
    ['E466', '466'],
    ['e-466', '466'],
    ['INS 466', '466'],
    ['Cellulose gum', '466'],
    ['CELLULOSE  GUM', '466'],
    ['carboxymethyl cellulose', '466'],
    ['Vegetable Gum (466)', '466'],
    ['Thickener (Sodium Carboxymethylcellulose)', '466'],
    ['171', '171'],
    ['colour (171)', '171'],
    ['Colours (E171)', '171'],
    ['TiO2', '171'],
    ['titanium dioxide (171)', '171'],
    ['296', '296'],
    ['Acidity Regulator (Malic Acid)', '296'],
    ['Food acid (296)', '296'],
    ['malic acid (296)', '296'],
  ])('%j → INS %s', (query, ins) => {
    expect(lookup(query)?.ins).toBe(ins);
  });

  it.each(['', 'sugar', '9999', 'colour (153)', 'Emulsifiers'])('%j → undefined', (query) => {
    expect(lookup(query)).toBeUndefined();
  });

  it('resolves bracketed INS sub-numbers', () => {
    const lecithin = AdditiveEntrySchema.parse(entry()) as AdditiveEntry;
    const index = buildIndex([lecithin]);
    for (const q of ['322(i)', '322i', '322 (i)', 'E322(i)', 'emulsifier (322i)', 'Soy Lecithin']) {
      expect(lookupIn(index, q)?.ins, q).toBe('322(i)');
    }
    expect(lookupIn(index, '322(ii)')).toBeUndefined();
  });
});
