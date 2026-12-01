// @vitest-environment happy-dom
/**
 * The real Coles trolley drawer fixture (tests/fixtures/coles/cart/trolley-drawer/). It runs
 * in happy-dom rather than linkedom (fixtures.test.ts) because the quantity is a select's
 * `value` DOM property, which linkedom doesn't implement for a select with no `selected`
 * option.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  activeRules,
  applyItemRules,
  cartPriceIs,
  cartRootSelectors,
  findCartSummaryAnchor,
} from '../../src/extract/rules';

const DIR = join(__dirname, '../fixtures/coles/cart/trolley-drawer');

function load(): Document {
  return new DOMParser().parseFromString(
    readFileSync(join(DIR, 'page.html'), 'utf8'),
    'text/html',
  ) as Document;
}

interface ExpectedLine {
  sku: string;
  name: string;
  packSize: { value: number; unit: string };
  quantity: number;
  unitPrice: number;
  lineTotal: number | null;
  available: boolean;
}

const expected = (
  JSON.parse(readFileSync(join(DIR, 'expected.json'), 'utf8')) as { items: ExpectedLine[] }
).items;

describe('Coles trolley drawer fixture', () => {
  it('reads every line with the bundled rules', () => {
    const doc = load();
    const root = doc.querySelector(cartRootSelectors('coles')[0] as string);
    expect(root).not.toBeNull();
    const { items, failures } = applyItemRules(root as Element, 'coles', 'cart');
    expect(failures).toEqual([]);
    expect(items.map((i) => i.fields)).toEqual(
      expected.map((e) =>
        e.available
          ? {
              sku: e.sku,
              name: e.name,
              packSize: e.packSize,
              quantity: e.quantity,
              // Every captured line has quantity 1, so the DOM price equals both.
              price: e.lineTotal,
            }
          : // Unavailable lines have no quantity picker and no price.
            { sku: e.sku, name: e.name, packSize: e.packSize },
      ),
    );
  });

  it('reads quantity from the select value property, not the screen-reader label', () => {
    const doc = load();
    const select = doc.querySelector<HTMLSelectElement>('select[name="1499340-quantity-utils"]');
    if (!select) throw new Error('fixture changed');
    // The sr-only label's first number is the pack size (120): the trap the rule avoids.
    expect(select.closest('label')?.textContent).toContain('120g quantity is 1 item');
    select.value = '2';
    const line = applyItemRules(doc, 'coles', 'cart').items.find((i) => i.fields.sku === '1499340');
    expect(line?.fields.quantity).toBe(2);
  });

  it('only marks failures for fields the unavailable line truly lacks', () => {
    const { items } = applyItemRules(load(), 'coles', 'cart');
    const unavailable = items.find((i) => i.fields.sku === '3974092');
    expect(unavailable?.failures.map((f) => [f.field, f.reason])).toEqual([
      ['quantity', 'not-found'],
      ['price', 'not-found'],
    ]);
  });

  it('docks the summary at the top of the drawer body', () => {
    const doc = load();
    const root = doc.querySelector('section[data-testid="trolley-drawer"]');
    const anchor = findCartSummaryAnchor(doc, 'coles', root);
    expect(anchor?.element.getAttribute('data-testid')).toBe('drawer-body-trolley-drawer');
    expect(anchor?.position).toBe('first');
  });

  it('leaves the price kind unconfirmed until a quantity ≥ 2 line is captured', () => {
    expect(cartPriceIs('coles')).toBeNull();
    expect(cartPriceIs('woolworths')).toBeNull();
  });

  it('keeps the Woolworths cart rules as unverified placeholders', () => {
    const cart = activeRules().rules.retailers.woolworths?.cart;
    const all = [
      ...(cart?.items ?? []),
      ...Object.values(cart?.fields ?? {}).flat(),
      ...(cart?.cartRoot ?? []),
    ];
    expect(all.length).toBeGreaterThan(0);
    for (const rule of all) expect(rule?.verified).toBe(false);
  });
});
