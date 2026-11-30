/**
 * Stale __NEXT_DATA__ guard. After a Next.js client-side navigation from product A to
 * product B, the ld+json describes B but script#__NEXT_DATA__ still describes A
 * (docs/retailer-data.md, "SPA navigation"). Nothing of A may be returned for B.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseHTML } from 'linkedom';
import { describe, expect, it } from 'vitest';
import bundled from '../../data/extract-rules.json';
import type { Retailer } from '../../src/contract';
import { applyRules } from '../../src/extract/rules';
import { ExtractRules, type ExtractRulesInput } from '../../src/extract/rules-schema';

const ROOT = join(__dirname, '../fixtures');
const html = (path: string) => readFileSync(join(ROOT, path, 'page.html'), 'utf8');
const ldJson = (page: string) =>
  /<script[^>]*type="application\/ld\+json"[^>]*>[\s\S]*?<\/script>/.exec(page)?.[0] ?? '';
const nextData = (page: string) =>
  /<script id="__NEXT_DATA__"[^>]*>[\s\S]*?<\/script>/.exec(page)?.[0] ?? '';

/** The page after an SPA navigation: B's ld+json, A's (stale) __NEXT_DATA__. */
function navigated(fromA: string, toB: string, body = ''): Document {
  const a = html(fromA);
  const b = html(toB);
  const page = `<!doctype html><html><head>${ldJson(b)}${nextData(a)}</head><body>${body}</body></html>`;
  return parseHTML(page).document as unknown as Document;
}

const CASES: { retailer: Retailer; a: string; b: string; bSku: string }[] = [
  {
    retailer: 'coles',
    a: 'coles/product/1839540-pickers-garlic-bread-dippers',
    b: 'coles/product/1422700-arancini-out-of-stock',
    bSku: '1422700',
  },
  {
    retailer: 'coles',
    a: 'coles/product/1422700-arancini-out-of-stock',
    b: 'coles/product/1840186-popcorn-chicken-no-data',
    bSku: '1840186',
  },
  {
    retailer: 'woolworths',
    a: 'woolworths/product/6094113-snack-hq-fruit-bar',
    b: 'woolworths/product/571556-broccolini-green-beans',
    bSku: '571556',
  },
  {
    retailer: 'woolworths',
    a: 'woolworths/product/6094113-snack-hq-fruit-bar',
    b: 'woolworths/product/133211-bananas-loose',
    bSku: '133211',
  },
];

describe('stale __NEXT_DATA__ after SPA navigation', () => {
  it.each(CASES)('$retailer: $a → $b returns nothing of product A', ({ retailer, a, b, bSku }) => {
    // Sanity: on its own full page load, A does have the data that must not leak.
    const own = applyRules(
      parseHTML(html(a)).document as unknown as Document,
      retailer,
      'product',
    ).fields;
    expect(own.ingredients).toBeDefined();
    expect(own.nutrition).toBeDefined();

    const { fields, failures } = applyRules(navigated(a, b), retailer, 'product');
    // Identity comes from B's ld+json.
    expect(fields.sku).toBe(bSku);
    // Nothing read from A's script.
    for (const f of [
      'ingredients',
      'allergensContains',
      'allergensMayContain',
      'nutrition',
      'servingSize',
      'packSize',
      'hsr',
    ] as const) {
      expect(fields[f], f).toBeUndefined();
    }
    // Every field that does come back is B's own value, as on a full load of B.
    const ownB = applyRules(
      parseHTML(html(b)).document as unknown as Document,
      retailer,
      'product',
    ).fields;
    for (const [f, v] of Object.entries(fields)) expect(v, f).toEqual(ownB[f as keyof typeof ownB]);
    const text = JSON.stringify(fields);
    expect(text).not.toContain(String(own.ingredients).slice(0, 20));
    // Reported, so the caller can show "reload for details" instead of a verdict.
    expect(failures[0]).toEqual({ field: 'page', reason: 'stale' });
  });

  it('falls back to the rendered panel (dom alternatives) for the stale fields', () => {
    const doc = navigated(
      'coles/product/1839540-pickers-garlic-bread-dippers',
      'coles/product/1422700-arancini-out-of-stock',
      '<div data-testid="product-ingredients"> Rice Mixture (65%), Canola Oil. </div>',
    );
    const { fields } = applyRules(doc, 'coles', 'product');
    expect(fields.ingredients).toBe('Rice Mixture (65%), Canola Oil.');
    expect(fields.nutrition).toBeUndefined();
  });

  it('does not read a script it cannot verify (no ld+json sku)', () => {
    const page = html('coles/product/1839540-pickers-garlic-bread-dippers');
    const doc = parseHTML(page.replace(ldJson(page), '')).document as unknown as Document;
    const { fields, failures } = applyRules(doc, 'coles', 'product');
    expect(fields).toEqual({});
    expect(failures[0]).toEqual({ field: 'page', reason: 'unverified' });
  });

  it('does not read scripts when the rules give no scriptIdentity', () => {
    const input = structuredClone(bundled) as ExtractRulesInput;
    const coles = input.retailers.coles?.product as { scriptIdentity?: unknown };
    delete coles.scriptIdentity;
    const rules = ExtractRules.parse(input);
    const doc = parseHTML(html('coles/product/1839540-pickers-garlic-bread-dippers'))
      .document as unknown as Document;
    const { fields, failures } = applyRules(doc, 'coles', 'product', rules);
    expect(fields.ingredients).toBeUndefined();
    expect(fields.sku).toBe('1839540'); // ld+json still read
    expect(failures[0]).toEqual({ field: 'page', reason: 'unverified' });
  });
});
