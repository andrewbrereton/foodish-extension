import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  canonicalContent,
  canonicalNumber,
  contentHash,
  ExtractedProduct,
  HASH_VERSION,
  normaliseText,
} from '../../src/contract';
import vectors from '../fixtures/hash/vectors.json';

type Vector = {
  id: string;
  note: string;
  input: unknown;
  canonical: string;
  sha256: string;
  sameAs?: string;
  differsFrom?: string;
};

const cases = vectors.cases as Vector[];
const byId = new Map(cases.map((c) => [c.id, c]));

describe('golden vectors', () => {
  it('has the current hash version and enough cases', () => {
    expect(vectors.hashVersion).toBe(HASH_VERSION);
    expect(cases.length).toBeGreaterThanOrEqual(12);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
  });

  it.each(cases.map((c) => [c.id, c] as const))('%s', async (_, c) => {
    const product = ExtractedProduct.parse(c.input);
    expect(canonicalContent(product)).toBe(c.canonical);
    // Independent check of the WebCrypto path.
    expect(createHash('sha256').update(c.canonical, 'utf8').digest('hex')).toBe(c.sha256);
    expect(await contentHash(product)).toBe(c.sha256);

    if (c.sameAs) expect(c.sha256).toBe(byId.get(c.sameAs)?.sha256);
    if (c.differsFrom) {
      const other = byId.get(c.differsFrom);
      expect(other).toBeDefined();
      expect(c.sha256).not.toBe(other?.sha256);
    }
  });
});

describe('normaliseText', () => {
  it.each([
    ['  Sugar,   Salt\n', 'sugar, salt'],
    ['Sugar\u00a0\u2003Salt', 'sugar salt'],
    ['\u2018a\u2019 \u201cb\u201d \u2032c\u2033', `'a' "b" 'c"`],
    ['a\u2013b\u2014c\u2212d\u2011e', 'a-b-c-d-e'],
    ['\uff08a\uff09 \uff3bb\uff3d \u3010c\u3011', '(a) [b] [c]'],
    ['a\uff0cb\uff1bc\uff1ad', 'a,b;c:d'],
    ['Salt ( 1.50 % ) , Sugar', 'salt (1.5%), sugar'],
    ['2.0g, 3.000, 4.10', '2g, 3, 4.1'],
    ['1.2.3 and 10.50.', '1.2.3 and 10.5.'],
    ['100g', '100g'],
    ['Cre\u0300me', 'cr\u00e8me'],
    ['so\u00adya\u200b', 'soya'],
    ['\ufeff', ''],
    ['[ a ]', '[a]'],
  ])('%j → %j', (input, expected) => {
    expect(normaliseText(input)).toBe(expected);
  });

  it('never reorders', () => {
    expect(normaliseText('Water, Sugar')).not.toBe(normaliseText('Sugar, Water'));
  });
});

describe('canonicalNumber', () => {
  it.each([
    [1.5, 1.5],
    [1.0, 1],
    [-0, 0],
    [0.1 + 0.2, 0.3],
    [1.2 * 1000, 1200],
    [12.3456, 12.346],
    [0.0004, 0],
  ])('%d → %d', (input, expected) => {
    expect(Object.is(canonicalNumber(input), expected)).toBe(true);
  });

  it('rejects non-finite numbers', () => {
    expect(() => canonicalNumber(Number.NaN)).toThrow(RangeError);
    expect(() => canonicalNumber(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});
