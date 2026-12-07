/**
 * Real retailer fixtures (tests/fixtures/<retailer>/<page-type>/<name>/): the bundled rules
 * must reproduce every expected.json exactly. A product page passes only if every rule used
 * on it is marked verified, and vice versa, so `verified: true` in data/extract-rules.json
 * always means "checked against a real page".
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseHTML } from 'linkedom';
import { describe, expect, it } from 'vitest';
import type { Retailer } from '../../src/contract';
import { activeRules, applyItemRules, applyRules, type FieldValues } from '../../src/extract/rules';

const ROOT = join(__dirname, '../fixtures');

const load = (dir: string): Document =>
  parseHTML(readFileSync(join(dir, 'page.html'), 'utf8')).document as unknown as Document;

/** expected.json without its maintainer keys (_source, _notes). */
function expectedOf(dir: string): Record<string, unknown> {
  const raw = JSON.parse(readFileSync(join(dir, 'expected.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  return Object.fromEntries(Object.entries(raw).filter(([k]) => !k.startsWith('_')));
}

/** expected.json's _invalid: fields the page gives but the parsers rightly reject. */
function invalidOf(dir: string): string[] {
  const raw = JSON.parse(readFileSync(join(dir, 'expected.json'), 'utf8')) as {
    _invalid?: string[];
  };
  return raw._invalid ?? [];
}

/** The product-page fields in expected.json's shape (an ExtractedProduct subset). */
function asProduct(f: FieldValues) {
  return {
    gtin: f.gtin ?? null,
    sku: f.sku ?? null,
    name: f.name ?? null,
    brand: f.brand ?? null,
    price: f.price ?? null,
    packSize: f.packSize ?? null,
    servingSize: f.servingSize ?? null,
    ingredientsRaw: f.ingredients ?? null,
    // Never inferred: image-only and no-data pages look the same (#62, docs/retailer-data.md).
    ingredientsIsImage: false,
    allergens: { contains: f.allergensContains ?? [], mayContain: f.allergensMayContain ?? [] },
    nutrition: f.nutrition ?? null,
    hsr: f.hsr ?? null,
  };
}

function cases(retailer: Retailer, pageType: string) {
  const dir = join(ROOT, retailer, pageType);
  return readdirSync(dir).map((name) => ({ name, dir: join(dir, name) }));
}

const RETAILERS: Retailer[] = ['coles', 'woolworths'];

describe.each(RETAILERS)('%s product fixtures', (retailer) => {
  it.each(cases(retailer, 'product'))('$name', ({ dir }) => {
    const { fields, failures } = applyRules(load(dir), retailer, 'product');
    expect(asProduct(fields)).toEqual(expectedOf(dir));
    // Never a stale or unverifiable script on a full page load.
    expect(failures.filter((f) => f.field === 'page')).toEqual([]);
    // Nothing was found and then rejected, except what expected.json's _invalid lists (a
    // value the page gives that the parsers deliberately won't guess at): every other miss
    // is a true absence.
    expect(failures.filter((f) => f.reason === 'invalid').map((f) => f.field)).toEqual(
      invalidOf(dir),
    );
  });
});

describe('approximate sizes', () => {
  it.each([
    ['409499-bananas-loose', ['packSize']],
    ['1422700-arancini-out-of-stock', ['servingSize']],
    ['1839540-pickers-garlic-bread-dippers', undefined],
  ])('coles %s → %j', (name, expected) => {
    const doc = load(join(ROOT, 'coles/product', name));
    expect(applyRules(doc, 'coles', 'product').approximate).toEqual(expected);
  });
});

describe.each(RETAILERS)('%s list fixtures', (retailer) => {
  it.each(cases(retailer, 'list'))('$name', ({ dir }) => {
    const { items, failures } = applyItemRules(load(dir), retailer, 'list');
    expect(failures).toEqual([]);
    const expected = expectedOf(dir).items as Record<string, unknown>[];
    // Tiles carry no GTIN on either site (expected gtin: null).
    expect(items.map(({ fields }) => ({ ...fields, gtin: fields.gtin ?? null }))).toEqual(expected);
  });
});

describe('verified flags', () => {
  it('marks a rule verified only where the real fixtures exercise it', () => {
    // Every verified product/list alternative must be one the fixtures above can reach:
    // jsonld/script paths, and DOM rules only on list pages (no product DOM captured).
    for (const retailer of RETAILERS) {
      const r = activeRules().rules.retailers[retailer];
      for (const alts of Object.values(r?.product?.fields ?? {})) {
        for (const a of alts ?? []) if (a.source === 'dom') expect(a.verified).toBe(false);
      }
      // Cart rules are verified only for a retailer with a captured cart (Coles, #21; checked
      // in cart-fixture.test.ts). Woolworths' are placeholders until its cart is captured.
      const cartCaptured = existsSync(join(ROOT, retailer, 'cart'));
      for (const alts of Object.values(r?.cart?.fields ?? {})) {
        for (const a of alts ?? []) if (!cartCaptured) expect(a.verified).toBe(false);
      }
      for (const a of r?.cart?.cartRoot ?? []) if (!cartCaptured) expect(a.verified).toBe(false);
    }
  });
});
