import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseHTML } from 'linkedom';
import { describe, expect, it } from 'vitest';
import { detectPage } from '../../src/extract/page';

const fixture = (name: string): Document =>
  parseHTML(readFileSync(join(__dirname, '../fixtures/synthetic', name), 'utf8'))
    .document as unknown as Document;

const C = 'https://www.coles.com.au';
const W = 'https://www.woolworths.com.au';

describe('detectPage', () => {
  it.each([
    // Coles
    [`${C}/product/example-rolled-oats-750g-2345678`, 'product', '2345678'],
    [`${C}/product/example-rolled-oats-750g-2345678/`, 'product', '2345678'],
    [`${C}/product/example-rolled-oats-750g-2345678?pid=x#top`, 'product', '2345678'],
    [`${C}/product/2345678`, 'product', '2345678'],
    [`${C}/search?q=oats`, 'list', undefined],
    [`${C}/search/products?q=oats`, 'list', undefined],
    [`${C}/browse/pantry/breakfast`, 'list', undefined],
    [`${C}/on-special`, 'list', undefined],
    [`${C}/on-special/pantry`, 'list', undefined],
    [`${C}/trolley`, 'cart', undefined],
    [`${C}/checkout/delivery`, 'cart', undefined],
    [`${C}/`, 'other', undefined],
    [`${C}/product/example-without-number`, 'other', undefined],
    [`${C}/searching`, 'other', undefined],
    [`${C}/recipes-inspiration`, 'other', undefined],
    // Woolworths
    [`${W}/shop/productdetails/345678/example-greek-yoghurt-1kg`, 'product', '345678'],
    [`${W}/shop/productdetails/345678`, 'product', '345678'],
    [`${W}/shop/ProductDetails/345678/x`, 'product', '345678'],
    [`${W}/shop/search/products?searchTerm=yoghurt`, 'list', undefined],
    [`${W}/shop/browse/dairy-eggs-fridge/yoghurt`, 'list', undefined],
    [`${W}/shop/specials`, 'list', undefined],
    [`${W}/shop/specials/half-price`, 'list', undefined],
    [`${W}/shop/cart`, 'cart', undefined],
    [`${W}/shop/checkout`, 'cart', undefined],
    [`${W}/shop/productdetails/abc/x`, 'other', undefined],
    [`${W}/shop/recipes`, 'other', undefined],
    [`${W}/`, 'other', undefined],
  ] as const)('%s → %s %s', (url, pageType, sku) => {
    const page = detectPage(url);
    expect(page?.pageType).toBe(pageType);
    expect(page?.sku).toBe(sku);
    expect(page?.retailer).toBe(url.startsWith(C) ? 'coles' : 'woolworths');
  });

  it('accepts a URL object', () => {
    expect(detectPage(new URL(`${W}/shop/cart`))).toEqual({
      retailer: 'woolworths',
      pageType: 'cart',
    });
  });

  it('returns null for other hosts and unparseable URLs', () => {
    expect(detectPage('https://example.com/product/x-123')).toBeNull();
    expect(detectPage('not a url')).toBeNull();
  });

  it('falls back to the document: an unknown route with a JSON-LD Product is a product page', () => {
    expect(detectPage(`${C}/some/new/route`, fixture('jsonld-coles.html'))).toEqual({
      retailer: 'coles',
      pageType: 'product',
    });
    expect(detectPage(`${C}/some/new/route`, fixture('list.html'))?.pageType).toBe('other');
  });

  it('trusts a list or cart URL over a stray Product block', () => {
    expect(detectPage(`${C}/trolley`, fixture('jsonld-coles.html'))?.pageType).toBe('cart');
  });
});
