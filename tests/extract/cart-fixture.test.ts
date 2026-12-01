// @vitest-environment happy-dom
/**
 * The real cart fixtures: the Coles trolley drawer (tests/fixtures/coles/cart/trolley-drawer/)
 * and the Woolworths side cart (tests/fixtures/woolworths/cart/side-cart/). They run in
 * happy-dom rather than linkedom (fixtures.test.ts) because the quantity is a DOM property (a
 * select's or a number input's `value`), which isn't in the serialised HTML: each test sets it
 * from expected.json, as the live page holds it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyItemRules,
  cartPriceIs,
  cartRootSelectors,
  findCartSummaryAnchor,
} from '../../src/extract/rules';

const DIR = join(__dirname, '../fixtures/coles/cart/trolley-drawer');
const WOW_DIR = join(__dirname, '../fixtures/woolworths/cart/side-cart');

function parse(dir: string): Document {
  return new DOMParser().parseFromString(
    readFileSync(join(dir, 'page.html'), 'utf8'),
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

/** The Coles drawer with each select's chosen value set, as the live page holds it. */
function load(): Document {
  const doc = parse(DIR);
  for (const e of expected) {
    const select = doc.querySelector<HTMLSelectElement>(`select[name="${e.sku}-quantity-utils"]`);
    if (select) select.value = String(e.quantity);
  }
  return doc;
}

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
              // The DOM price is the line total (the quantity-14 line shows it).
              price: e.lineTotal,
            }
          : // Unavailable lines have no quantity picker and no price.
            { sku: e.sku, name: e.name, packSize: e.packSize },
      ),
    );
  });

  it('reads quantity from the select value property, not the screen-reader label', () => {
    const doc = parse(DIR);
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

  it('treats the Coles DOM price as the line total', () => {
    expect(cartPriceIs('coles')).toBe('line');
    const kiwi = expected.find((e) => e.sku === '6979376');
    expect(kiwi?.quantity).toBeGreaterThanOrEqual(2);
    expect(kiwi?.lineTotal).toBeCloseTo((kiwi?.unitPrice ?? 0) * (kiwi?.quantity ?? 0), 2);
  });
});

interface WowExpectedLine {
  sku: string;
  name: string;
  quantity: number;
  lineTotal: number;
  unitPrice: number;
}

const wowExpected = (
  JSON.parse(readFileSync(join(WOW_DIR, 'expected.json'), 'utf8')) as { items: WowExpectedLine[] }
).items;

/** The Woolworths side cart with each quantity input's value set, as the live page holds it. */
function loadWow(): Document {
  const doc = parse(WOW_DIR);
  const inputs = doc.querySelectorAll<HTMLInputElement>(
    'wow-cart-item input.cartControls-quantityInput',
  );
  wowExpected.forEach((e, i) => {
    const input = inputs[i];
    if (!input) throw new Error('fixture changed');
    input.value = String(e.quantity);
  });
  return doc;
}

describe('Woolworths side cart fixture', () => {
  it('reads every line with the bundled rules', () => {
    const doc = loadWow();
    const root = doc.querySelector(cartRootSelectors('woolworths')[0] as string);
    expect(root?.tagName.toLowerCase()).toBe('wow-side-cart-panel');
    const { items, failures } = applyItemRules(root as Element, 'woolworths', 'cart');
    expect(failures).toEqual([]);
    expect(items.map((i) => i.fields)).toEqual(
      wowExpected.map((e) => ({
        sku: e.sku,
        name: e.name,
        quantity: e.quantity,
        price: e.lineTotal,
      })),
    );
  });

  it('reads the quantity from the input value property, which has no attribute', () => {
    const doc = parse(WOW_DIR);
    const input = doc.querySelector<HTMLInputElement>('input.cartControls-quantityInput');
    expect(input?.hasAttribute('value')).toBe(false);
    if (input) input.value = '5';
    expect(applyItemRules(doc, 'woolworths', 'cart').items[0]?.fields.quantity).toBe(5);
  });

  it('treats the price as the line total', () => {
    expect(cartPriceIs('woolworths')).toBe('line');
    for (const e of wowExpected) expect(e.lineTotal).toBeCloseTo(e.unitPrice * e.quantity, 2);
  });

  it('docks the summary above the product list, inside the drawer dialog', () => {
    const doc = loadWow();
    const root = doc.querySelector('wow-side-cart-panel');
    const anchor = findCartSummaryAnchor(doc, 'woolworths', root);
    expect(anchor?.element.tagName.toLowerCase()).toBe('wow-cart-products');
    expect(anchor?.position).toBe('before');
    expect(anchor?.element.closest('[role="dialog"][aria-modal="true"]')).not.toBeNull();
  });
});
