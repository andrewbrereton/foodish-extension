// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ExtractedProduct } from '../../src/contract';
import { toExtractedProduct } from '../../src/contribute/extracted';
import { type ApplyResult, applyRules, findProduct } from '../../src/extract';

const doc = (name: string): Document =>
  new DOMParser().parseFromString(
    readFileSync(join(__dirname, '../fixtures/synthetic', name), 'utf8'),
    'text/html',
  ) as unknown as Document;

const NOW = new Date('2026-12-01T01:02:03Z');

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
    ['ingredients not found', 'ingredients', 'not-found'],
    ['ingredients invalid', 'ingredients', 'invalid'],
    ['nutrition not found', 'nutrition', 'not-found'],
    ['nutrition invalid', 'nutrition', 'invalid'],
    ['pack size invalid', 'packSize', 'invalid'],
    ['allergens invalid', 'allergensContains', 'invalid'],
  ] as const)('contributes nothing when %s', (_n, field, reason) => {
    const { result, identity } = fixtureResult();
    expect(toExtractedProduct('coles', drop(result, field, reason), identity, NOW)).toBeNull();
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
