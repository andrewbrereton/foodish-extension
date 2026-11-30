import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseHTML } from 'linkedom';
import { describe, expect, it } from 'vitest';
import { inspectPage } from '../../src/extract/content';
import { findProduct } from '../../src/extract/jsonld';

const html = (s: string): Document => parseHTML(s).document as unknown as Document;
const fixture = (name: string): Document =>
  html(readFileSync(join(__dirname, '../fixtures/synthetic', name), 'utf8'));
const ld = (product: object) =>
  html(
    `<html><head><script type="application/ld+json">${JSON.stringify({ '@type': 'Product', ...product })}</script></head></html>`,
  );

describe('findProduct', () => {
  it('reads a single Product block (brand object, gtin13, offers object)', () => {
    expect(findProduct(fixture('jsonld-coles.html'), 'coles')).toEqual({
      gtin: '9301234567897',
      sku: '2345678',
      name: 'Example Rolled Oats 750g',
      brand: 'Example Mills',
      price: 3.8,
    });
  });

  it('reads a Product in @graph with an array @type, string brand, gtin14 and offers array', () => {
    expect(findProduct(fixture('jsonld-woolworths-graph.html'), 'woolworths')).toEqual({
      gtin: '09312345678907',
      sku: '345678',
      name: 'Example Greek Yoghurt 1kg',
      brand: 'Example Dairy',
      price: 6.5,
    });
  });

  it('finds the Product among several blocks (top-level array, generic gtin, no sku)', () => {
    for (const retailer of ['coles', 'woolworths'] as const) {
      expect(findProduct(fixture('jsonld-multiple.html'), retailer)).toEqual({
        gtin: '9312345678907',
        name: 'Example Tomato Sauce 500mL',
        brand: 'Example Foods',
        price: 2.75,
      });
    }
  });

  it('drops a GTIN with a bad check digit', () => {
    const id = findProduct(fixture('jsonld-invalid-gtin.html'), 'coles');
    expect(id).toEqual({
      sku: '4567890',
      name: 'Example Crackers 200g',
      brand: 'Example Bakery',
      price: 3,
    });
    expect(id).not.toHaveProperty('gtin');
  });

  it('falls through to the next GTIN key when the first is invalid', () => {
    const doc = ld({ gtin13: '9301234567890', gtin: '9301234567897' });
    expect(findProduct(doc, 'woolworths')?.gtin).toBe('9301234567897');
  });

  it.each([
    ['too short', '12345'],
    ['letters', '930123456789X'],
    ['blank', '  '],
  ])('drops a GTIN that is %s', (_, gtin) => {
    expect(findProduct(ld({ gtin13: gtin, name: 'X' }), 'coles')).toEqual({ name: 'X' });
  });

  it('ignores non-JSON-LD alternatives (an h1 is not identity)', () => {
    const doc = html(
      '<html><head><script type="application/ld+json">{"@type":"Product"}</script></head><body><h1>Heading</h1></body></html>',
    );
    expect(findProduct(doc, 'coles')).toEqual({});
  });

  it('returns undefined when there is no Product', () => {
    expect(findProduct(fixture('list.html'), 'coles')).toBeUndefined();
    expect(findProduct(html('<html><body><h1>Oats</h1></body></html>'), 'coles')).toBeUndefined();
  });
});

describe('inspectPage', () => {
  it('uses the URL SKU when the JSON-LD has none', () => {
    const snap = inspectPage(
      'https://www.coles.com.au/product/example-tomato-sauce-500ml-8765432',
      fixture('jsonld-multiple.html'),
      'coles',
    );
    expect(snap.page).toEqual({ retailer: 'coles', pageType: 'product', sku: '8765432' });
    expect(snap.identity?.sku).toBe('8765432');
    expect(snap.identity?.gtin).toBe('9312345678907');
  });

  it('prefers the JSON-LD SKU', () => {
    const snap = inspectPage(
      'https://www.woolworths.com.au/shop/productdetails/111/x',
      fixture('jsonld-woolworths-graph.html'),
      'woolworths',
    );
    expect(snap.identity?.sku).toBe('345678');
  });

  it('gives a URL-only identity on a product page without JSON-LD', () => {
    const snap = inspectPage(
      'https://www.woolworths.com.au/shop/productdetails/111/x',
      html('<html></html>'),
      'woolworths',
    );
    expect(snap.identity).toEqual({ sku: '111' });
  });

  it('reads no identity on list pages or the other retailer', () => {
    const doc = fixture('jsonld-coles.html');
    expect(
      inspectPage('https://www.coles.com.au/search?q=x', doc, 'coles').identity,
    ).toBeUndefined();
    expect(
      inspectPage('https://www.coles.com.au/product/x-1', doc, 'woolworths').identity,
    ).toBeUndefined();
  });
});
