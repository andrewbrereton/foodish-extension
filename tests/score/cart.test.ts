/** Cart summary arithmetic (docs/methodology.md, "Cart summary"). Table-driven. */
import { describe, expect, it } from 'vitest';
import type { Nutrients, Quantity } from '../../src/contract';
import { type CartLine, cartMetrics, hundreds, lineSpend } from '../../src/score';

function per100(energyKj: number | null, extra: Partial<Nutrients> = {}): Nutrients {
  return {
    energyKj,
    proteinG: 10,
    fatTotalG: 5,
    fatSaturatedG: 1,
    carbohydrateG: 50,
    sugarsG: 20,
    dietaryFibreG: 4,
    sodiumMg: 100,
    ...extra,
  };
}

function line(key: string, over: Partial<CartLine> = {}): CartLine {
  return {
    key,
    name: `Item ${key}`,
    quantity: 1,
    price: 5,
    packSize: { value: 500, unit: 'g' },
    packSizeApproximate: false,
    record: 'found',
    nova: 1,
    per100: per100(1000),
    watchlistHits: [],
    ...over,
  };
}

const g = (value: number): Quantity => ({ value, unit: 'g' });

describe('hundreds', () => {
  it.each<[Quantity | null, number | null]>([
    [g(500), 5],
    [{ value: 1.5, unit: 'kg' }, 15],
    [{ value: 375, unit: 'mL' }, 3.75],
    [{ value: 2, unit: 'L' }, 20],
    [{ value: 12, unit: 'each' }, null],
    [null, null],
  ])('%j → %s', (q, expected) => {
    expect(hundreds(q)).toBe(expected);
  });
});

describe('energy share (headline)', () => {
  it.each<[string, CartLine[], number | null]>([
    // The methodology example: 2 × 500 g NOVA 4 at 1600 kJ (16 000) + 2 L milk at 270 (5400).
    [
      'methodology example (g and mL mixed)',
      [
        line('cereal', { nova: 4, quantity: 2, per100: per100(1600) }),
        line('milk', { packSize: { value: 2, unit: 'L' }, per100: per100(270) }),
      ],
      16000 / 21400,
    ],
    ['all NOVA 4', [line('a', { nova: 4 }), line('b', { nova: 4 })], 1],
    ['no NOVA 4', [line('a', { nova: 1 }), line('b', { nova: 3 })], 0],
    ['kg vs g', [line('a', { nova: 4, packSize: { value: 1, unit: 'kg' } }), line('b')], 10 / 15],
    [
      'quantity multiplies',
      [line('a', { nova: 4, quantity: 3 }), line('b', { quantity: 1 })],
      0.75,
    ],
    [
      'unknown lines are excluded, not counted as zero',
      [
        line('a', { nova: 4 }),
        line('b'),
        line('c', { record: 'missing', nova: null, per100: null }),
        line('d', { nova: null }),
        line('e', { packSize: { value: 6, unit: 'each' } }),
        line('f', { per100: per100(null) }),
        line('g', { record: 'unavailable', nova: null, per100: null }),
      ],
      0.5,
    ],
    ['nothing known', [line('c', { record: 'missing', nova: null, per100: null })], null],
    ['empty cart', [], null],
    ['known but zero energy', [line('water', { per100: per100(0) })], null],
    [
      'approximate sizes still count',
      [
        line('a', { nova: 4, packSize: g(170), packSizeApproximate: true }),
        line('b', { packSize: g(170) }),
      ],
      0.5,
    ],
  ])('%s', (_name, lines, expected) => {
    const m = cartMetrics(lines, null);
    if (expected === null) expect(m.energy.share).toBeNull();
    else expect(m.energy.share).toBeCloseTo(expected, 10);
  });

  it('reports the kJ totals and counts', () => {
    const m = cartMetrics(
      [
        line('a', { nova: 4, quantity: 2, per100: per100(1600) }),
        line('b', { packSize: { value: 2, unit: 'L' }, per100: per100(270) }),
        line('c', { record: 'missing', nova: null, per100: null }),
      ],
      null,
    );
    expect(m.energy).toEqual({ upfKj: 16000, knownKj: 21400, share: 16000 / 21400 });
    expect(m.lineCount).toBe(3);
    expect(m.knownCount).toBe(2);
  });

  it.each<[string, CartLine[], boolean]>([
    ['empty cart', [], false],
    ['all known', [line('a'), line('b')], true],
    ['exactly half known', [line('a'), line('b', { record: 'missing', nova: null })], true],
    [
      'fewer than half known',
      [line('a'), line('b', { nova: null }), line('c', { record: 'missing', nova: null })],
      false,
    ],
  ])('enough data for a headline figure: %s', (_name, lines, expected) => {
    expect(cartMetrics(lines, null).enoughData).toBe(expected);
  });

  it('counts approximate pack sizes among known lines only', () => {
    const m = cartMetrics(
      [
        line('a', { packSizeApproximate: true }),
        line('b', { packSizeApproximate: true, nova: null }),
      ],
      null,
    );
    expect(m.approximateCount).toBe(1);
  });
});

describe('unknown lines', () => {
  it.each<[string, Partial<CartLine>, string]>([
    ['not in snapshot', { record: 'missing', nova: null, per100: null }, 'not-in-snapshot'],
    ['store unavailable', { record: 'unavailable', nova: null, per100: null }, 'data-unavailable'],
    ['NOVA unknown', { nova: null }, 'nova-unknown'],
    ['pack size "each"', { packSize: { value: 1, unit: 'each' } }, 'pack-size-unknown'],
    ['no pack size', { packSize: null }, 'pack-size-unknown'],
    ['no energy', { per100: per100(null) }, 'energy-unknown'],
    ['no nutrition', { per100: null }, 'energy-unknown'],
  ])('%s → %s', (_name, over, reason) => {
    const m = cartMetrics([line('x', over)], null);
    expect(m.unknown).toEqual([{ key: 'x', name: 'Item x', reason }]);
    expect(m.knownCount).toBe(0);
  });
});

describe('spend', () => {
  const lines = [
    line('a', { nova: 4, quantity: 2, price: 4 }),
    line('b', { nova: 1, quantity: 1, price: 6 }),
    line('c', { record: 'missing', nova: null, per100: null, quantity: 3, price: 2 }),
  ];

  it('unit prices are multiplied by quantity', () => {
    // a: 8, b: 6, c: 6 → total 20, known 14, NOVA 4 8.
    expect(cartMetrics(lines, 'unit').spend).toEqual({
      total: 20,
      known: 14,
      upf: 8,
      upfShare: 8 / 14,
      unknownShare: 6 / 20,
    });
  });

  it('line totals are used as they are', () => {
    // a: 4, b: 6, c: 2 → total 12, known 10, NOVA 4 4.
    expect(cartMetrics(lines, 'line').spend).toEqual({
      total: 12,
      known: 10,
      upf: 4,
      upfShare: 0.4,
      unknownShare: 2 / 12,
    });
  });

  it('is hidden while the price kind is unconfirmed', () => {
    expect(cartMetrics(lines, null).spend).toBeNull();
  });

  it('is hidden when any line has no price', () => {
    expect(cartMetrics([...lines, line('d', { price: null })], 'line').spend).toBeNull();
  });

  it('has no shares when nothing costs anything', () => {
    const s = cartMetrics([line('a', { price: 0 })], 'unit').spend;
    expect(s?.upfShare).toBeNull();
    expect(s?.unknownShare).toBeNull();
  });

  it.each<[CartLine['price'], number, 'unit' | 'line', number | null]>([
    [3, 2, 'unit', 6],
    [3, 2, 'line', 3],
    [null, 2, 'unit', null],
  ])('lineSpend(%s × %s, %s) = %s', (price, quantity, kind, expected) => {
    expect(lineSpend(line('x', { price, quantity }), kind)).toBe(expected);
  });
});

describe('nutrient totals', () => {
  it('sums grams over lines with a pack size and that nutrient, whatever the NOVA group', () => {
    const m = cartMetrics(
      [
        // 2 × 500 g at 10 g protein / 100 g = 100 g protein.
        line('a', { quantity: 2 }),
        // 1 L at 3.4 g / 100 mL = 34 g protein; NOVA unknown still counts for nutrients.
        line('b', {
          nova: null,
          packSize: { value: 1, unit: 'L' },
          per100: per100(270, { proteinG: 3.4, sugarsG: 4.8, dietaryFibreG: undefined }),
        }),
        line('c', { packSize: { value: 4, unit: 'each' } }),
        line('d', { record: 'missing', nova: null, per100: null }),
      ],
      null,
    );
    expect(m.nutrients.proteinG.grams).toBeCloseTo(134, 10);
    expect(m.nutrients.proteinG.lines).toBe(2);
    expect(m.nutrients.sugarsG.grams).toBeCloseTo(200 + 48, 10);
    // b has no fibre row.
    expect(m.nutrients.dietaryFibreG).toEqual({ grams: 40, lines: 1 });
  });
});

describe('watch-list', () => {
  it('counts lines with hits and lists distinct labels', () => {
    const m = cartMetrics(
      [
        line('a', { watchlistHits: ['Tartrazine (102)'] }),
        line('b', { watchlistHits: ['Tartrazine (102)', 'Sodium benzoate (211)'] }),
        line('c'),
      ],
      null,
    );
    expect(m.watchlist).toEqual({
      lines: 2,
      labels: ['Tartrazine (102)', 'Sodium benzoate (211)'],
    });
  });
});

describe('drivers', () => {
  it('lists up to 5 NOVA 4 lines by energy, largest first, with their share of known energy', () => {
    const lines = [
      line('small', { nova: 4, per100: per100(100) }), // 500
      line('big', { nova: 4, per100: per100(2000) }), // 10 000
      line('mid', { nova: 4, per100: per100(1000) }), // 5000
      line('m2', { nova: 4, per100: per100(900) }), // 4500
      line('m3', { nova: 4, per100: per100(800) }), // 4000
      line('m4', { nova: 4, per100: per100(700) }), // 3500
      line('whole', { nova: 1, per100: per100(2000) }), // 10 000
      line('unknown', { nova: null, per100: per100(5000) }),
    ];
    const m = cartMetrics(lines, null);
    expect(m.drivers.map((d) => d.key)).toEqual(['big', 'mid', 'm2', 'm3', 'm4']);
    expect(m.drivers[0]?.kj).toBe(10000);
    expect(m.drivers[0]?.share).toBeCloseTo(10000 / 37500, 10);
  });

  it('is empty without NOVA 4 lines', () => {
    expect(cartMetrics([line('a')], null).drivers).toEqual([]);
  });
});
