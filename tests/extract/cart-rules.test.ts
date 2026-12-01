// @vitest-environment happy-dom
/** Rules vocabulary added for the cart (#21): property reads, titleSuffixPackSize, cart keys. */
import { describe, expect, it } from 'vitest';
import bundled from '../../data/extract-rules.json';
import { isApproximate, titleSuffixPackSize, titleSuffixPackSizeOf } from '../../src/extract/post';
import { applyItemRules } from '../../src/extract/rules';
import { type ExtractRulesInput, parseRules } from '../../src/extract/rules-schema';

function withColesCart(cart: unknown): ExtractRulesInput {
  const copy = structuredClone(bundled) as unknown as {
    retailers: { coles: Record<string, unknown> };
  };
  copy.retailers.coles.cart = cart;
  return copy as unknown as ExtractRulesInput;
}

const cartWithQuantityRead = (read: unknown) => ({
  items: [{ source: 'dom', selector: 'li' }],
  fields: {
    quantity: [
      { source: 'dom', selector: 'select', read, post: ['number'] },
      { source: 'dom', selector: '.qty', post: ['number'] },
    ],
  },
});

describe('titleSuffixPackSize', () => {
  it.each([
    ['Coles Baby Spinach | 120g', { value: 120, unit: 'g' }],
    ['Coles Simply Australian Raw Sugar | 1Kg', { value: 1, unit: 'kg' }],
    ['Sorbent 3 Ply Toilet Paper | 16 Pack', { value: 16, unit: 'each' }],
    ['Brand | Name with | bar | 6 x 375mL', { value: 2250, unit: 'mL' }],
    ['Coles Bananas | approx. 170g', { value: 170, unit: 'g' }],
    ['Coles Milk | 2L ', { value: 2, unit: 'L' }],
    // No "|": the size is never guessed from the rest of the name.
    ['Coles Baby Spinach 120g', null],
    ['Brand | Name', null],
    ['Brand | 500g + 100g', null],
    ['', null],
  ])('%j → %j', (title, expected) => {
    const q = titleSuffixPackSizeOf(title);
    expect(q === null ? null : { value: q.value, unit: q.unit }).toEqual(expected);
  });

  it('marks an approximate suffix', () => {
    expect(isApproximate(titleSuffixPackSizeOf('Coles Bananas | approx. 170g'))).toBe(true);
    expect(isApproximate(titleSuffixPackSizeOf('Coles Baby Spinach | 120g'))).toBe(false);
  });

  it('maps over arrays', () => {
    expect(titleSuffixPackSize(['A | 1L', 'B'])).toEqual([{ value: 1, unit: 'L' }]);
  });
});

describe('read: { kind: "property" }', () => {
  it.each(['value', 'selectedIndex', 'checked'])(
    'accepts %s in the bundled (strict) schema',
    (name) => {
      const r = parseRules(
        withColesCart(cartWithQuantityRead({ kind: 'property', name })),
        'strict',
      );
      expect(r.success).toBe(true);
    },
  );

  it.each(['innerHTML', 'outerHTML', 'textContent', 'constructor', '__proto__', 'onclick'])(
    'rejects %s in strict mode',
    (name) => {
      const r = parseRules(
        withColesCart(cartWithQuantityRead({ kind: 'property', name })),
        'strict',
      );
      expect(r.success).toBe(false);
    },
  );

  it.each([
    { kind: 'property', name: 'innerHTML' },
    { kind: 'method', name: 'value' },
  ])('skips %j in compatible mode, keeping the next alternative', (read) => {
    const r = parseRules(withColesCart(cartWithQuantityRead(read)), 'compatible');
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.skipped).toBe(1);
    expect(r.data.retailers.coles?.cart?.fields.quantity).toHaveLength(1);
  });

  it('rejects a malformed property read (known kind, no name) even in compatible mode', () => {
    const r = parseRules(withColesCart(cartWithQuantityRead({ kind: 'property' })), 'compatible');
    expect(r.success).toBe(false);
  });

  it('reads the property, not the attribute', () => {
    document.body.replaceChildren();
    const li = document.createElement('li');
    const select = document.createElement('select');
    for (const v of ['1', '2', '3']) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = v;
      select.append(o);
    }
    select.value = '3';
    li.append(select);
    document.body.append(li);
    const parsed = parseRules(
      withColesCart(cartWithQuantityRead({ kind: 'property', name: 'value' })),
      'strict',
    );
    if (!parsed.success) throw parsed.error;
    const { items } = applyItemRules(document, 'coles', 'cart', parsed.data);
    expect(items[0]?.fields.quantity).toBe(3);
    // The attribute form reads nothing: a select has no value attribute.
    const attr = parseRules(withColesCart(cartWithQuantityRead({ attr: 'value' })), 'strict');
    if (!attr.success) throw attr.error;
    expect(applyItemRules(document, 'coles', 'cart', attr.data).items[0]?.fields.quantity).toBe(
      undefined,
    );
  });
});

describe('cart page keys', () => {
  const base = { items: [{ source: 'dom', selector: 'li' }], fields: {} };

  it.each(['unit', 'line'])('accepts priceIs %s', (priceIs) => {
    const r = parseRules(withColesCart({ ...base, priceIs }), 'strict');
    expect(r.success && r.data.retailers.coles?.cart?.priceIs).toBe(priceIs);
  });

  it('rejects an unknown priceIs in strict mode and drops it in compatible mode', () => {
    const cart = { ...base, priceIs: 'perKg' };
    expect(parseRules(withColesCart(cart), 'strict').success).toBe(false);
    const r = parseRules(withColesCart(cart), 'compatible');
    expect(r.success).toBe(true);
    expect(r.success && r.data.retailers.coles?.cart?.priceIs).toBeUndefined();
  });

  it('accepts cartRoot and cartSummaryAnchor', () => {
    const r = parseRules(
      withColesCart({
        ...base,
        cartRoot: [{ selector: 'section' }],
        cartSummaryAnchor: [{ selector: 'div', position: 'first' }],
      }),
      'strict',
    );
    expect(r.success).toBe(true);
  });

  it('skips a cartSummaryAnchor with an unknown position in compatible mode', () => {
    const r = parseRules(
      withColesCart({
        ...base,
        cartSummaryAnchor: [
          { selector: 'div', position: 'sideways' },
          { selector: 'div', position: 'after' },
        ],
      }),
      'compatible',
    );
    expect(r.success && r.data.retailers.coles?.cart?.cartSummaryAnchor).toHaveLength(1);
  });
});
