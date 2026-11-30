import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseHTML } from 'linkedom';
import { afterEach, describe, expect, it } from 'vitest';
import bundled from '../../data/extract-rules.json';
import {
  activeRules,
  applyItemRules,
  applyRules,
  findJsonLdProduct,
  findPanelAnchor,
  loadRules,
  resolvePath,
  resultsContainerSelectors,
} from '../../src/extract/rules';
import { ExtractRules, type ExtractRulesInput } from '../../src/extract/rules-schema';

const fixture = (name: string): Document =>
  parseHTML(readFileSync(join(__dirname, '../fixtures/synthetic', name), 'utf8'))
    .document as unknown as Document;

const rules = (input: ExtractRulesInput) => ExtractRules.parse(input);

afterEach(() => {
  loadRules(null);
});

describe('resolvePath', () => {
  const data = { a: { b: [{ c: 1 }, { c: 2 }, { d: 3 }] }, '@type': 'X', 'x.y': 5 };
  it.each([
    ['a.b[1].c', 2],
    ['a.b[*].c', [1, 2]],
    ['@type', 'X'],
    ['["x.y"]', 5],
    ['a.b[9].c', undefined],
    ['a.missing', undefined],
    ['a.b.c', undefined],
    ['a[*]', undefined],
    ['constructor', undefined],
    ['a.b.length', undefined],
    ['a.b[c=2]', undefined], // a number never equals the text "2"
  ])('%s → %j', (path, expected) => {
    expect(resolvePath(data, path)).toEqual(expected);
  });
});

describe('resolvePath [key=value]', () => {
  const info = {
    additionalInfo: [
      { title: 'Dimensions', description: '1 x 2 mm' },
      { title: 'Ingredients', description: 'Oats' },
      { title: 'Allergen', description: 'Contains Milk' },
      { title: 'Allergen', description: 'Contains Soy' },
    ],
  };
  it.each([
    ['additionalInfo[title=Ingredients].description', 'Oats'],
    ['additionalInfo[title=ingredients].description', undefined], // exact match only
    ['additionalInfo[title=Ingredient].description', undefined],
    ['additionalInfo[title=Allergen].description', undefined], // two matches: ambiguous
    ['additionalInfo[nope=Ingredients]', undefined],
    ['additionalInfo[0][title=Dimensions]', undefined], // not an array
  ])('%s → %j', (path, expected) => {
    expect(resolvePath(info, path)).toEqual(expected);
  });
});

describe('findJsonLdProduct', () => {
  it('skips non-Product blocks and finds a Product in @graph, ignoring broken JSON', () => {
    expect(findJsonLdProduct(fixture('product-embedded.html'))?.sku).toBe('1234567');
    expect(findJsonLdProduct(fixture('product-dom.html'))?.sku).toBe('7654321');
    expect(findJsonLdProduct(fixture('list.html'))).toBeUndefined();
  });
});

describe('loadRules', () => {
  const remote = { ...bundled, rulesVersion: 'remote-1' };

  it('uses the bundled rules by default', () => {
    expect(activeRules()).toMatchObject({ source: 'bundled', version: bundled.rulesVersion });
  });

  it('uses valid remote rules whose version matches the manifest', () => {
    const r = loadRules({ data: remote, version: 'remote-1' });
    expect(r).toMatchObject({ source: 'remote', version: 'remote-1' });
    expect(activeRules()).toBe(r);
  });

  it('falls back to the bundled rules when the remote copy is invalid', () => {
    const r = loadRules({ data: { ...remote, formatVersion: 99 }, version: 'remote-1' });
    expect(r.source).toBe('bundled');
    expect(r.rejected).toMatch(/^invalid: formatVersion/);
  });

  it.each([null, 'text', [], { rulesVersion: 'remote-1' }])(
    'falls back for junk input %j',
    (data) => {
      expect(loadRules({ data, version: 'remote-1' }).source).toBe('bundled');
    },
  );

  it('falls back when the version differs from the manifest', () => {
    const r = loadRules({ data: remote, version: 'remote-2' });
    expect(r.source).toBe('bundled');
    expect(r.rejected).toMatch(/version mismatch/);
  });

  it('goes back to bundled when the remote is withdrawn', () => {
    loadRules({ data: remote, version: 'remote-1' });
    expect(loadRules(null).source).toBe('bundled');
  });

  describe('forward compatibility', () => {
    // A file from a later release: new keys at every level, a new field, a new source kind,
    // a new post-processor and a new anchor position, next to rules this build knows.
    const newer = {
      formatVersion: 1,
      rulesVersion: 'r',
      futureTopLevel: { anything: true },
      retailers: {
        coles: {
          futurePageKey: 1,
          product: {
            futureFieldKey: [],
            fields: {
              name: [
                { source: 'dom', selector: 'h1', post: ['trim', 'futureProcessor'] },
                { source: 'futureSource', selector: 'h1' },
                { source: 'dom', selector: 'h1', post: ['trim'], futureAltKey: 'x' },
              ],
              packSize: [
                {
                  source: 'dom',
                  selector: '.pack',
                  read: { attr: 'data-size' },
                  post: ['parsePackSize'],
                },
              ],
              futureField: [{ source: 'dom', selector: 'h1' }],
            },
            panelAnchor: [
              { selector: 'h1', position: 'futurePosition' },
              { selector: 'h1', position: 'after' },
            ],
          },
        },
        futureRetailer: { product: { fields: {} } },
      },
    };

    it('loads a newer file: unknown keys stripped, unknown vocabulary skipped and counted', () => {
      const r = loadRules({ data: newer, version: 'r' });
      expect(r).toMatchObject({ source: 'remote', version: 'r', skipped: 3 });
      expect(r.rejected).toBeUndefined();
      const product = r.rules.retailers.coles?.product;
      expect(product?.fields.name).toHaveLength(1);
      expect(Object.keys(product?.fields ?? {})).toEqual(['name', 'packSize']);
      expect(product?.panelAnchor).toEqual([
        { selector: 'h1', position: 'after', verified: false },
      ]);
      expect(r.rules).not.toHaveProperty('futureTopLevel');
      expect(r.rules.retailers).not.toHaveProperty('futureRetailer');
      expect(applyRules(fixture('product-dom.html'), 'coles', 'product').fields).toMatchObject({
        name: 'Example Apple Juice',
        packSize: { value: 2, unit: 'L' },
      });
    });

    it('still validates the keys it knows', () => {
      const bad = structuredClone(newer);
      (bad.retailers.coles.product.fields.name[2] as { selector: unknown }).selector = 42;
      const r = loadRules({ data: bad, version: 'r' });
      expect(r.source).toBe('bundled');
      expect(r.rejected).toMatch(/^invalid: /);
    });

    it('rejects the file if skipping leaves a field with no alternatives', () => {
      const r = loadRules({
        data: {
          ...newer,
          retailers: {
            coles: { product: { fields: { name: [{ source: 'futureSource', selector: 'h1' }] } } },
          },
        },
        version: 'r',
      });
      expect(r.source).toBe('bundled');
    });

    it('keeps the bundled rules when the extension is older than minExtVersion', () => {
      const data = { ...newer, minExtVersion: '1.10.0' };
      expect(loadRules({ data, version: 'r' }, '1.9.3')).toMatchObject({
        source: 'bundled',
        rejected: 'needs extension 1.10.0, this is 1.9.3',
      });
      expect(loadRules({ data, version: 'r' }, null).source).toBe('bundled');
      expect(loadRules({ data, version: 'r' }, '1.10').source).toBe('remote');
      expect(loadRules({ data, version: 'r' }, '2.0.0.1').source).toBe('remote');
    });

    it('the strict schema (bundled file, CI) still rejects unknown keys and vocabulary', () => {
      expect(ExtractRules.safeParse(newer).success).toBe(false);
      expect(ExtractRules.safeParse({ ...bundled, minExtVersion: '1.2.3' }).success).toBe(true);
      expect(ExtractRules.safeParse({ ...bundled, minExtVersion: '1.x' }).success).toBe(false);
    });
  });
});

describe('applyRules (generic rules on a synthetic page)', () => {
  // The pre-#51 placeholder rules, kept as a synthetic test of the generic post-processors.
  const generic = rules(
    JSON.parse(
      readFileSync(join(__dirname, '../fixtures/synthetic/generic-rules.json'), 'utf8'),
    ) as ExtractRulesInput,
  );

  it('extracts every product field from the Coles-shaped fixture', () => {
    const { fields, failures } = applyRules(
      fixture('product-embedded.html'),
      'coles',
      'product',
      generic,
    );
    expect(failures).toEqual([]);
    expect(fields).toEqual({
      sku: '1234567',
      gtin: '9300000000002',
      name: 'Example Muesli Bar',
      brand: 'Example Brand',
      price: 4.5,
      packSize: { value: 180, unit: 'g' },
      servingSize: { value: 30, unit: 'g' },
      ingredients: 'Oats (45%), Sugar, Vegetable Oil, Emulsifier (Soy Lecithin), Flavour',
      allergensContains: ['Oats', 'Soy'],
      allergensMayContain: ['Milk', 'Peanut & Tree Nuts'],
      nutrition: {
        basis: '100g',
        per100: {
          energyKj: 1800,
          proteinG: 7,
          fatTotalG: 15,
          fatSaturatedG: 3,
          carbohydrateG: 60,
          sugarsG: 20,
          dietaryFibreG: 5,
          sodiumMg: 100,
        },
        perServe: {
          energyKj: 540,
          proteinG: 2.1,
          fatTotalG: 4.5,
          fatSaturatedG: 0.9,
          carbohydrateG: 18,
          sugarsG: 6,
          dietaryFibreG: 1.5,
          sodiumMg: 30,
        },
      },
      hsr: 3.5,
      categoryPath: ['Pantry', 'Breakfast', 'Muesli Bars'],
    });
  });
});

describe('applyRules (custom rules)', () => {
  const domRules = rules({
    formatVersion: 1,
    rulesVersion: 'test',
    retailers: {
      woolworths: {
        product: {
          fields: {
            sku: [{ source: 'jsonld', path: 'sku' }],
            brand: [
              { source: 'jsonld', path: 'brand.name' },
              { source: 'jsonld', path: 'brand' },
            ],
            price: [
              { source: 'jsonld', path: 'offers.price', post: ['number'] },
              { source: 'jsonld', path: 'offers[0].price', post: ['number'] },
            ],
            packSize: [
              {
                source: 'dom',
                selector: '.pack',
                read: { attr: 'data-size' },
                post: ['parsePackSize'],
              },
            ],
            ingredients: [
              { source: 'script', scriptType: 'application/json', path: 'product.ingredients' },
              { source: 'dom', selector: '.ingredients', post: ['trim'] },
            ],
            allergensContains: [{ source: 'dom', selector: '.allergens', post: ['splitComma'] }],
            hsr: [
              { source: 'dom', selector: '.hsr', read: { attr: 'data-rating' }, post: ['number'] },
            ],
            nutrition: [
              {
                source: 'dom',
                selector: 'table.nip',
                read: 'html',
                post: ['stripHtml', 'parseNutritionTable'],
              },
            ],
            categoryPath: [{ source: 'dom', selector: '.crumb', all: true }],
            gtin: [{ source: 'dom', selector: 'h1', post: ['number'] }],
            servingSize: [{ source: 'dom', selector: '[[[', post: ['parsePackSize'] }],
          },
        },
      },
    },
  });

  it('falls through alternatives, reads the DOM and reports failures by reason', () => {
    const { fields, failures } = applyRules(
      fixture('product-dom.html'),
      'woolworths',
      'product',
      domRules,
    );
    expect(fields).toMatchObject({
      sku: '7654321',
      brand: 'Example Co',
      price: 3.2,
      packSize: { value: 2, unit: 'L' },
      ingredients: 'Reconstituted Apple Juice (99%), Food Acid (Ascorbic Acid)',
      hsr: 2.5,
      categoryPath: ['Drinks', 'Juice'],
    });
    expect(fields.nutrition).toMatchObject({
      basis: '100mL',
      per100: { energyKj: 184, sugarsG: 10, sodiumMg: 5, fatTotalG: 0 },
      perServe: { energyKj: 460 },
    });
    expect(failures).toEqual([
      { field: 'allergensContains', reason: 'not-found' },
      { field: 'gtin', reason: 'invalid' },
      { field: 'servingSize', reason: 'not-found' },
    ]);
  });

  it('rejects a value of the wrong shape for the field', () => {
    const r = rules({
      formatVersion: 1,
      rulesVersion: 'test',
      retailers: {
        coles: {
          product: {
            fields: {
              hsr: [{ source: 'jsonld', path: 'sku', post: ['number'] }],
              name: [{ source: 'jsonld', path: 'brand' }],
            },
          },
        },
      },
    });
    const { fields, failures } = applyRules(
      fixture('product-embedded.html'),
      'coles',
      'product',
      r,
    );
    expect(fields).toEqual({});
    expect(failures).toEqual([
      { field: 'hsr', reason: 'invalid' },
      { field: 'name', reason: 'invalid' },
    ]);
  });

  it('reports a page with no rules', () => {
    const empty = rules({ formatVersion: 1, rulesVersion: 'test', retailers: {} });
    expect(applyRules(fixture('product-dom.html'), 'coles', 'product', empty)).toEqual({
      fields: {},
      failures: [{ field: 'page', reason: 'no-rules' }],
    });
  });

  it('uses the active (remote) rules by default', () => {
    const remote = {
      formatVersion: 1,
      rulesVersion: 'r',
      retailers: { coles: { product: { fields: { name: [{ source: 'dom', selector: 'h1' }] } } } },
    };
    loadRules({ data: remote, version: 'r' });
    expect(applyRules(fixture('product-dom.html'), 'coles', 'product').fields).toEqual({
      name: 'Example Apple Juice',
    });
  });
});

describe('applyItemRules', () => {
  const listRules = rules({
    formatVersion: 1,
    rulesVersion: 'test',
    retailers: {
      coles: {
        list: {
          items: [
            { source: 'dom', selector: '.no-such-tile' },
            { source: 'dom', selector: 'article.tile' },
          ],
          fields: {
            name: [{ source: 'dom', selector: 'h2', post: ['trim'] }],
            price: [{ source: 'dom', selector: '.price', post: ['number'] }],
            packSize: [{ source: 'dom', selector: '.size', post: ['parsePackSize'] }],
          },
        },
      },
    },
  });

  it('extracts fields inside each tile', () => {
    const { items, failures } = applyItemRules(fixture('list.html'), 'coles', 'list', listRules);
    expect(failures).toEqual([]);
    expect(items.map((i) => i.element.getAttribute('data-sku'))).toEqual(['111', '222', '333']);
    expect(items.map((i) => i.fields)).toEqual([
      { name: 'Example Oats 750g', price: 3, packSize: { value: 750, unit: 'g' } },
      { name: 'Example Rice 1kg', price: 2.5, packSize: { value: 1, unit: 'kg' } },
      { name: 'Example Lemons', packSize: { value: 1, unit: 'each' } },
    ]);
    expect(items[2]?.failures).toEqual([{ field: 'price', reason: 'not-found' }]);
  });

  it('reports when no item is found or there are no rules', () => {
    expect(applyItemRules(fixture('product-dom.html'), 'coles', 'list', listRules)).toEqual({
      items: [],
      failures: [{ field: 'items', reason: 'not-found' }],
    });
    expect(applyItemRules(fixture('list.html'), 'coles', 'cart', listRules).failures).toEqual([
      { field: 'page', reason: 'no-rules' },
    ]);
  });
});

describe('findPanelAnchor', () => {
  const withAnchors = (panelAnchor: unknown) =>
    rules({
      formatVersion: 1,
      rulesVersion: 't',
      retailers: { coles: { product: { fields: {}, panelAnchor } } },
    } as ExtractRulesInput);
  const { document } = parseHTML('<main><section id="details"><h1>X</h1></section></main>');
  const doc = document as unknown as Document;

  it('returns the first matching selector, skipping invalid and missing ones', () => {
    const r = withAnchors([
      { selector: '[[bad' },
      { selector: '#missing' },
      { selector: '#details', position: 'last' },
      { selector: 'h1' },
    ]);
    const found = findPanelAnchor(doc, 'coles', r);
    expect(found?.element.id).toBe('details');
    expect(found?.position).toBe('last');
  });

  it('defaults the position to after', () => {
    expect(findPanelAnchor(doc, 'coles', withAnchors([{ selector: 'h1' }]))?.position).toBe(
      'after',
    );
  });

  it('returns null when nothing matches or there are no anchors', () => {
    expect(findPanelAnchor(doc, 'coles', withAnchors([{ selector: '#nope' }]))).toBeNull();
    expect(findPanelAnchor(doc, 'woolworths', withAnchors([{ selector: 'h1' }]))).toBeNull();
  });

  it('rejects an unknown position', () => {
    expect(() => withAnchors([{ selector: 'h1', position: 'replace' }])).toThrow();
  });

  it('is in the bundled rules for both retailers', () => {
    const b = ExtractRules.parse(bundled);
    expect(b.retailers.coles?.product?.panelAnchor?.length).toBeGreaterThan(0);
    expect(b.retailers.woolworths?.product?.panelAnchor?.length).toBeGreaterThan(0);
  });

  it('rejects the badge-only corner positions', () => {
    expect(() => withAnchors([{ selector: 'h1', position: 'top-right' }])).toThrow();
  });

  // Element skeletons of the live product pages (checked 2026-12-01): attributes the selectors
  // use, no content.
  it.each([
    [
      'coles',
      '<div data-testid="pdp-image"></div><div data-testid="pdp-cta"><div data-testid="product-hat"></div><div data-testid="product-buy"><h1 data-testid="title"></h1></div><div></div></div>',
      'product-buy',
    ],
    [
      'woolworths',
      '<div class="image-gallery"></div><div><div id="product-details-panel"><section><div id="product-details-panel"><h1></h1></div></section></div></div>',
      'outer product-details-panel',
    ],
  ] as const)('the bundled %s anchor matches the live layout', (retailer, html, want) => {
    const page = parseHTML(`<main>${html}</main>`).document as unknown as Document;
    const found = findPanelAnchor(page, retailer);
    expect(found?.position).toBe('after');
    if (retailer === 'coles') expect(found?.element.getAttribute('data-testid')).toBe(want);
    // The id is used twice (nested): the outer element, before the details section, wins.
    else expect(found?.element.querySelector('section')).not.toBeNull();
  });
});

describe('resultsContainerSelectors', () => {
  it('lists the rules in order, or nothing', () => {
    const r = rules({
      formatVersion: 1,
      rulesVersion: 't',
      retailers: {
        coles: {
          list: {
            items: [{ source: 'dom', selector: 'li' }],
            fields: {},
            resultsContainer: [{ selector: '#a' }, { selector: '.b', verified: true }],
          },
        },
      },
    } as ExtractRulesInput);
    expect(resultsContainerSelectors('coles', r)).toEqual(['#a', '.b']);
    expect(resultsContainerSelectors('woolworths', r)).toEqual([]);
  });

  it('rejects a container rule that is not just a selector', () => {
    const withContainer = (resultsContainer: unknown) =>
      rules({
        formatVersion: 1,
        rulesVersion: 't',
        retailers: {
          coles: {
            list: { items: [{ source: 'dom', selector: 'li' }], fields: {}, resultsContainer },
          },
        },
      } as ExtractRulesInput);
    expect(() => withContainer([])).toThrow();
    expect(() => withContainer([{ selector: '#a', position: 'after' }])).toThrow();
    expect(() => withContainer([{ selector: '#a', read: 'html' }])).toThrow();
  });

  it('is in the bundled rules for both retailers, verified', () => {
    const b = ExtractRules.parse(bundled);
    for (const retailer of ['coles', 'woolworths'] as const) {
      const list = b.retailers[retailer]?.list;
      expect(list?.resultsContainer?.every((c) => c.verified)).toBe(true);
      expect(list?.badgeAnchor?.every((a) => a.verified)).toBe(true);
    }
  });
});

describe('bundled rules: product-page sku (#42)', () => {
  it('has no script sku alternatives (unreachable behind the stale-script guard)', () => {
    const rules = bundled as {
      retailers: Record<string, { product?: { fields: { sku?: { source: string }[] } } }>;
    };
    for (const [retailer, pages] of Object.entries(rules.retailers)) {
      const sources = pages.product?.fields.sku?.map((a) => a.source) ?? [];
      expect(sources, retailer).not.toContain('script');
      expect(sources, retailer).toContain('jsonld');
    }
  });
});
