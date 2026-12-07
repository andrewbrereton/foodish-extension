// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ExtractedProduct } from '../../src/contract';
import { toExtractedProduct } from '../../src/contribute/extracted';
import { type ApplyResult, applyRules, findProduct } from '../../src/extract';
import { parseIngredients } from '../../src/parse';
import { additivesIn, classifyNova, colourFor, DEFAULT_SETTINGS } from '../../src/score';

const doc = (name: string): Document =>
  new DOMParser().parseFromString(
    readFileSync(join(__dirname, '../fixtures/synthetic', name), 'utf8'),
    'text/html',
  ) as unknown as Document;

const NOW = new Date('2026-12-01T01:02:03Z');

/** Woolworths 6076224: ingredients and nutrition only in the back-of-pack image (#62). */
function imageOnlyFixture() {
  const d = new DOMParser().parseFromString(
    readFileSync(
      join(__dirname, '../fixtures/woolworths/product/6076224-mr-chens-beef-noodles/page.html'),
      'utf8',
    ),
    'text/html',
  ) as unknown as Document;
  return {
    result: applyRules(d, 'woolworths', 'product'),
    identity: findProduct(d, 'woolworths'),
  };
}

function fixtureResult() {
  const d = doc('product-embedded.html');
  return { result: applyRules(d, 'coles', 'product'), identity: findProduct(d, 'coles') };
}

describe('toExtractedProduct', () => {
  it('builds a strict ExtractedProduct from a complete extraction', () => {
    const { result, identity } = fixtureResult();
    const p = toExtractedProduct('coles', result, identity, NOW);
    expect(p).not.toBeNull();
    expect(ExtractedProduct.parse(p)).toEqual(p);
    expect(p).toMatchObject({
      retailer: 'coles',
      retailerSku: '1234567',
      ingredientsIsImage: false,
      extractedAt: '2026-12-01T01:02:03.000Z',
    });
    expect(p?.ingredientsRaw).toContain('Oats');
    expect(p?.nutrition.per100.energyKj).toBe(1800);
  });

  const drop = (
    r: ApplyResult,
    field: keyof ApplyResult['fields'],
    reason: 'not-found' | 'invalid',
  ) => {
    const fields = { ...r.fields };
    delete fields[field];
    return { fields, failures: [...r.failures, { field, reason }] } satisfies ApplyResult;
  };

  it.each([
    ['ingredients invalid', 'ingredients', 'invalid'],
    ['nutrition invalid', 'nutrition', 'invalid'],
    ['pack size invalid', 'packSize', 'invalid'],
    ['allergens invalid', 'allergensContains', 'invalid'],
  ] as const)('contributes nothing when %s', (_n, field, reason) => {
    const { result, identity } = fixtureResult();
    expect(toExtractedProduct('coles', drop(result, field, reason), identity, NOW)).toBeNull();
  });

  it('contributes absent ingredients and nutrition as unknown', () => {
    const { result, identity } = fixtureResult();
    let r = drop(result, 'ingredients', 'not-found');
    r = drop(r, 'nutrition', 'not-found');
    const p = toExtractedProduct('coles', r, identity, NOW);
    expect(p).not.toBeNull();
    expect(p?.ingredientsRaw).toBeNull();
    expect(p?.ingredientsIsImage).toBe(false);
    expect(p?.nutrition.perServe).toBeNull();
    expect(Object.values(p?.nutrition.per100 ?? {}).every((v) => v === null)).toBe(true);
  });

  it.each(['ingredients', 'nutrition'] as const)(
    'contributes nothing when only %s is absent (likely a half-read page)',
    (field) => {
      const { result, identity } = fixtureResult();
      expect(
        toExtractedProduct('coles', drop(result, field, 'not-found'), identity, NOW),
      ).toBeNull();
    },
  );

  it('contributes an image-only product with ingredientsRaw null, never guessing "image"', () => {
    const { result, identity } = imageOnlyFixture();
    const p = toExtractedProduct('woolworths', result, identity, NOW);
    expect(p).not.toBeNull();
    expect(ExtractedProduct.parse(p)).toEqual(p);
    expect(p).toMatchObject({
      retailer: 'woolworths',
      retailerSku: '6076224',
      gtin: '19349673006314',
      name: "Mr Chen's Frozen Korean Style Beef Noodles 650g",
      brand: null,
      packSize: null,
      ingredientsRaw: null,
      ingredientsIsImage: false,
      allergens: { contains: [], mayContain: [] },
      hsr: null,
    });
    expect(p?.nutrition.per100.energyKj).toBeNull();
  });

  it('scores the image-only product grey (unknown), never green', () => {
    const { result, identity } = imageOnlyFixture();
    const p = toExtractedProduct('woolworths', result, identity, NOW);
    if (!p) throw new Error('expected a product');
    const parsed = parseIngredients(p.ingredientsRaw);
    const nova = classifyNova(parsed, p);
    expect(nova.group).toBeNull();
    const c = colourFor(
      { nova, additives: additivesIn(parsed), watchlistHits: [] },
      DEFAULT_SETTINGS,
    );
    expect(c.colour).toBe('grey');
  });

  it('contributes nothing without a SKU or a name', () => {
    const { result } = fixtureResult();
    const noSku = drop(result, 'sku', 'not-found');
    expect(toExtractedProduct('coles', noSku, {}, NOW)).toBeNull();
    const noName = drop(result, 'name', 'not-found');
    expect(toExtractedProduct('coles', noName, {}, NOW)).toBeNull();
  });

  it('contributes nothing when the page data may be stale', () => {
    const { result, identity } = fixtureResult();
    const stale: ApplyResult = {
      ...result,
      failures: [{ field: 'page', reason: 'stale' }, ...result.failures],
    };
    expect(toExtractedProduct('coles', stale, identity, NOW)).toBeNull();
  });

  it('treats allergens and pack size that are simply absent as none', () => {
    const { result, identity } = fixtureResult();
    let r = drop(result, 'allergensContains', 'not-found');
    r = drop(r, 'allergensMayContain', 'not-found');
    r = drop(r, 'packSize', 'not-found');
    const p = toExtractedProduct('coles', r, identity, NOW);
    expect(p?.allergens).toEqual({ contains: [], mayContain: [] });
    expect(p?.packSize).toBeNull();
  });

  it('contributes nothing for an empty page', () => {
    const d = new DOMParser().parseFromString('<p>x</p>', 'text/html') as unknown as Document;
    expect(
      toExtractedProduct('coles', applyRules(d, 'coles', 'product'), undefined, NOW),
    ).toBeNull();
  });
});
