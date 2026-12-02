import { describe, expect, it } from 'vitest';
import type { Nutrition } from '@/src/contract';
import {
  allergenStatementOf,
  colesNutritionOf,
  isApproximate,
  lastNumber,
  lowercase,
  NOT_STATED,
  number,
  nutritionOf,
  packSizeOf,
  parseNutritionTable,
  splitComma,
  splitLines,
  stripHtml,
  trim,
  woolworthsNutritionOf,
} from '../../src/extract/post';

describe('scalar post-processors', () => {
  it.each([
    [trim, '  a \n b  ', 'a b'],
    [trim, ['  x ', 'y '], ['x', 'y']],
    [trim, 42, '42'],
    [trim, {}, null],
    [lowercase, 'MiLK', 'milk'],
    [number, '$4.50', 4.5],
    [number, '1,234 kJ', 1234],
    [number, 3, 3],
    [number, '.5', 0.5],
    [number, 'Health Star Rating 3.5 stars', 3.5],
    [number, 'no digits', null],
    [number, ['1', 'x', '2'], [1, 2]],
    [stripHtml, '<p>Oats &amp; Honey</p>', 'Oats & Honey'],
    [stripHtml, 'a<br>b<br/>c', 'a\nb\nc'],
    [stripHtml, '&#169; &#x41; &bogus;', '© A &bogus;'],
    [stripHtml, '<script>x()</script>Text', 'Text'],
    [stripHtml, '<tr><td>Energy</td><td>1 kJ</td></tr>', 'Energy\t1 kJ'],
  ] as const)('%o(%j) → %j', (f, input, expected) => {
    expect(f(input)).toEqual(expected);
  });
});

describe('splitting', () => {
  it.each([
    [splitLines, 'a\n\n b \r\nc', ['a', 'b', 'c']],
    [splitLines, ['a\nb', 'c'], ['a', 'b', 'c']],
    [splitComma, 'Milk, Soy', ['Milk', 'Soy']],
    [
      splitComma,
      'Oats, Emulsifier (Soy Lecithin, 471), Salt',
      ['Oats', 'Emulsifier (Soy Lecithin, 471)', 'Salt'],
    ],
    [splitComma, ' , ', null],
  ] as const)('%o(%j) → %j', (f, input, expected) => {
    expect(f(input)).toEqual(expected);
  });
});

describe('packSizeOf', () => {
  it.each([
    ['500g', { value: 500, unit: 'g' }],
    ['500 GM', { value: 500, unit: 'g' }],
    ['1.25L', { value: 1.25, unit: 'L' }],
    ['375ml', { value: 375, unit: 'mL' }],
    ['2 litres', { value: 2, unit: 'L' }],
    ['1kg', { value: 1, unit: 'kg' }],
    ['6 x 375mL', { value: 2250, unit: 'mL' }],
    ['6x30g', { value: 180, unit: 'g' }],
    ['12 pack', { value: 12, unit: 'each' }],
    ['each', { value: 1, unit: 'each' }],
    ['1 Each', { value: 1, unit: 'each' }],
    ['15 Pack', { value: 15, unit: 'each' }],
    ['100.000000g', { value: 100, unit: 'g' }],
    ['40.0 G', { value: 40, unit: 'g' }],
    ['1.25L bottle', { value: 1.25, unit: 'L' }],
    ['500g + 100g', null],
    ['150-200g', null],
    ['500g (approx', null],
    ['500 furlongs', null],
    ['0g', null],
    ['', null],
  ])('%j → %j', (input, expected) => {
    expect(packSizeOf(input)).toEqual(expected);
  });
});

describe('nutritionOf', () => {
  const full = {
    energyKj: 1800,
    proteinG: 7,
    fatTotalG: 15,
    fatSaturatedG: 3,
    carbohydrateG: 60,
    sugarsG: 20,
    dietaryFibreG: 5,
    sodiumMg: 100,
  };

  it('reads rows of cells with a header naming the columns', () => {
    const rows = [
      ['', 'Per 100g', 'Per Serve'],
      ['Energy', '1800kJ', '540kJ'],
      ['Protein', '7.0g', '2.1g'],
      ['Fat, total', '15g', '4.5g'],
      ['- saturated', '3g', '0.9g'],
      ['Carbohydrate', '60g', '18g'],
      ['- sugars', '20g', '6g'],
      ['Dietary fibre', '5g', '1.5g'],
      ['Sodium', '100mg', '30mg'],
    ];
    const n = nutritionOf(rows);
    expect(n?.basis).toBe('100g');
    expect(n?.per100).toEqual(full);
    expect(n?.perServe?.energyKj).toBe(540);
  });

  it('never reads a 100g nutrient value or serving size as a header row', () => {
    const text =
      'Serving size\t100g\n\tPer serve\tPer 100g\nEnergy\t555kJ\t3700kJ\nFat, total\t15g\t100g\nSugars\t0g\t0g';
    const n = nutritionOf(text);
    expect(n?.per100.energyKj).toBe(3700);
    expect(n?.per100.fatTotalG).toBe(100);
    expect(n?.perServe?.fatTotalG).toBe(15);
  });

  it('reads the FSANZ layout (serve, then 100) from its header', () => {
    const text =
      'Avg qty\tPer serve\tPer 100g\nEnergy\t540kJ\t1800kJ\nSodium\t0.03g\t0.1g\nCarbohydrate\t18g\t60g';
    const n = nutritionOf(text);
    expect(n?.per100.energyKj).toBe(1800);
    expect(n?.per100.sodiumMg).toBe(100);
    expect(n?.perServe?.sodiumMg).toBe(30);
    expect(n?.per100.carbohydrateG).toBe(60);
    expect(n?.per100.proteinG).toBeNull();
  });

  it('rejects a 3-column table with no header rather than guess the column order (#42)', () => {
    // Serve-then-100 (FSANZ) and 100-then-serve tables look the same without a header.
    expect(nutritionOf('Energy\t540kJ\t1800kJ\nSodium\t0.03g\t0.1g')).toBeNull();
    expect(nutritionOf('Energy\t1800kJ\t540kJ\nSodium\t0.1g\t0.03g')).toBeNull();
    expect(
      nutritionOf([
        ['Energy', '540kJ', '1800kJ'],
        ['Protein', '2g', '7g'],
      ]),
    ).toBeNull();
    // A header naming only "per serve" still leaves the per-100 column unknown.
    expect(nutritionOf('\tPer serve\nEnergy\t540kJ\t1800kJ')).toBeNull();
    expect(nutritionOf('Per serve\nEnergy\t540kJ\nProtein\t2g')).toBeNull();
    expect(
      nutritionOf([
        ['', 'Per serve'],
        ['Energy', '540kJ'],
      ]),
    ).toBeNull();
    // Through the post-processor the rules engine uses for dom tables.
    expect(
      parseNutritionTable(
        stripHtml(
          '<table><tr><td>Energy</td><td>540kJ</td><td>1800kJ</td></tr><tr><td>Protein</td><td>2g</td><td>7g</td></tr></table>',
        ),
      ),
    ).toBeNull();
  });

  it('still reads a headerless 2-column table as label, per 100', () => {
    const n = nutritionOf('Energy\t1800kJ\nProtein\t7g');
    expect(n?.per100.energyKj).toBe(1800);
    expect(n?.perServe).toBeNull();
  });

  it('reads a per-100 only table and mL basis from a header without a label cell', () => {
    const n = nutritionOf('Per 100mL\nEnergy  184 kJ\nSugars  10 g');
    expect(n?.basis).toBe('100mL');
    expect(n?.per100.energyKj).toBe(184);
    expect(n?.per100.sugarsG).toBe(10);
    expect(n?.perServe).toBeNull();
  });

  it('reads row objects in value order', () => {
    const n = nutritionOf([
      { name: '', serve: 'Per serve', per100: 'Per 100g' },
      { name: 'Energy', serve: '100 kJ', per100: '400 kJ' },
      { name: 'Protein', serve: '1 g', per100: '4 g' },
    ]);
    expect(n?.per100.energyKj).toBe(400);
    expect(n?.perServe?.proteinG).toBe(1);
  });

  it('never converts kcal-only energy (unknown stays unknown)', () => {
    const n = nutritionOf([
      ['', 'Per serve', 'Per 100g'],
      ['Energy', '100 Cal', '400 Cal'],
      ['Protein', '1g', '4g'],
    ]);
    expect(n?.per100.energyKj).toBeNull();
  });

  it('returns null when nothing is recognised', () => {
    expect(nutritionOf('\tPer serve\tPer 100g\nProtein\t10g\t25g\nProtein\t1g\t2.5g')).toBeNull();
    expect(nutritionOf('Hello\nWorld')).toBeNull();
    expect(nutritionOf(42)).toBeNull();
    expect(nutritionOf([])).toBeNull();
  });
});

describe('approximate pack sizes', () => {
  it.each([
    ['approx. 170g', { value: 170, unit: 'g' }],
    ['Approx. 50g (2 pieces)', { value: 50, unit: 'g' }],
    ['approximately 1kg', { value: 1, unit: 'kg' }],
    ['170g approx', { value: 170, unit: 'g' }],
  ])('%j → %j, marked approximate', (input, expected) => {
    const q = packSizeOf(input);
    expect({ value: q?.value, unit: q?.unit }).toEqual(expected);
    expect(isApproximate(q)).toBe(true);
  });

  it('does not mark exact sizes', () => {
    expect(isApproximate(packSizeOf('170g'))).toBe(false);
  });
});

describe('lastNumber', () => {
  it.each([
    ['/product/nice-and-natural-nut-bars-180g-8221386', 8221386],
    ['/product/x-15-pack-5993316', 5993316],
    ['no digits', null],
    [42, 42],
  ])('%j → %j', (input, expected) => {
    expect(lastNumber(input)).toEqual(expected);
  });
});

describe('splitAllergenStatement', () => {
  const split = (s: string) => {
    const r = allergenStatementOf(s);
    return r && { contains: r.contains, mayContain: r.mayContain };
  };
  it.each([
    [
      'Contains Egg, Gluten, Milk, Soy, Wheat<br/>May Contain Pine Nut, Sesame',
      { contains: ['Egg', 'Gluten', 'Milk', 'Soy', 'Wheat'], mayContain: ['Pine Nut', 'Sesame'] },
    ],
    [
      'Contains Barley, Gluten, Milk, Wheat',
      { contains: ['Barley', 'Gluten', 'Milk', 'Wheat'], mayContain: [] },
    ],
    ['May Contain: Peanut, Tree Nuts.', { contains: [], mayContain: ['Peanut', 'Tree Nuts'] }],
    [
      'CONTAINS: Milk. May contain traces of Sesame',
      { contains: ['Milk'], mayContain: ['Sesame'] },
    ],
    ['Contains Milk &amp; Soy', { contains: ['Milk & Soy'], mayContain: [] }],
  ])('%j', (input, expected) => {
    expect(split(input)).toEqual(expected);
  });

  it.each([
    'Milk, Soy', // no "Contains": can't tell which list
    'Contains Milk. May be present: Sesame', // unknown precautionary wording
    'Contains Milk. May contain Soy. May contain Sesame', // two markers
    'Gluten Free',
    '',
  ])('rejects %j', (input) => {
    expect(allergenStatementOf(input)).toBeNull();
  });
});

describe('colesNutrition', () => {
  const block = (title: string, rows: [string, string][]) => ({
    title,
    nutrients: rows.map(([nutrient, value]) => ({ nutrient, value })),
  });
  const serve = block('Per Serving', [
    ['Energy (kJ)', '530 kJ'],
    ['Energy (Cal)', '127 Cal'],
    ['Protein', '2.95 g'],
    ['Fat - Total', '5.95 g'],
    ['Fat - Saturated', '1.25 g'],
    ['Fat - Transfat', '0.01 g'],
    ['Carbohydrate', '15.1 g'],
    ['Sugars - Total', 'LESS THAN 1 g'],
    ['Sodium', '307 mg'],
  ]);
  const per100 = block('Per 100g/ml', [
    ['Energy (kJ)', '1,060 kJ'],
    ['Protein', '5.9 g'],
    ['Fat - Total', '11.9 g'],
    ['Fat - Saturated', '2500 mg'],
    ['Carbohydrate', '30.2 g'],
    ['Sugars - Total', '1.6 g'],
    ['Dietary Fibre', '0.7 g'],
    ['Sodium', '0.614 g'],
  ]);
  const of = (breakdown: unknown[], servingSize: unknown = '50g') =>
    colesNutritionOf({ servingSize, breakdown });

  it('reads both blocks by title, in either order, converting units', () => {
    for (const breakdown of [
      [serve, per100],
      [per100, serve],
    ]) {
      expect(of(breakdown)).toEqual({
        basis: '100g',
        per100: {
          energyKj: 1060,
          proteinG: 5.9,
          fatTotalG: 11.9,
          fatSaturatedG: 2.5,
          carbohydrateG: 30.2,
          sugarsG: 1.6,
          dietaryFibreG: 0.7,
          sodiumMg: 614,
        },
        perServe: {
          energyKj: 530,
          proteinG: 2.95,
          fatTotalG: 5.95,
          fatSaturatedG: 1.25,
          carbohydrateG: 15.1,
          sugarsG: null,
          sodiumMg: 307,
        },
      });
    }
  });

  it('takes the basis from the serving size when the title says 100g/ml', () => {
    expect(of([per100], '250mL')?.basis).toBe('100mL');
    expect(of([block('Per 100mL', [['Energy (kJ)', '100 kJ']])], null)?.basis).toBe('100mL');
    expect(of([per100])?.perServe).toBeNull();
  });

  it.each([
    ['an unknown block title', [serve, block('Per Pack', [['Protein', '1 g']])]],
    ['two per-100 blocks', [per100, per100]],
    ['no per-100 block', [serve]],
    ['an unmappable unit', [block('Per 100g', [['Protein', '5 µg']])]],
    ['energy in the wrong unit', [block('Per 100g', [['Energy (kJ)', '5 g']])]],
    ['a value with no unit', [block('Per 100g', [['Protein', '5']])]],
    ['a range', [block('Per 100g', [['Protein', '5-6 g']])]],
    [
      'a nutrient stated twice',
      [
        block('Per 100g', [
          ['Fat - Total', '5 g'],
          ['Total fat', '6 g'],
        ]),
      ],
    ],
  ])('rejects %s', (_, breakdown) => {
    expect(of(breakdown as unknown[])).toBeNull();
  });

  it('rejects 100g/ml when the serving size cannot tell g from mL', () => {
    expect(of([per100], null)).toBeNull();
    expect(of([per100], '2 pieces')).toBeNull();
  });
});

describe('woolworthsNutrition', () => {
  /** The parsed panel; fails the test on NOT_STATED. */
  const parse = (v: unknown): Nutrition | null => {
    const n = woolworthsNutritionOf(v);
    if (n === NOT_STATED) throw new Error('unexpected NOT_STATED');
    return n;
  };
  const row = (Name: string, serve: string, per100: string, ServingSize = '40.0 G') => ({
    Name,
    Values: { 'Quantity Per Serving': serve, 'Quantity Per 100g / 100mL': per100 },
    ServingSize,
    ServingsPerPack: '1.0',
  });
  const rows = [
    row('Energy', '696.0kJ', '1740.0kJ'),
    row('Protein', '10.1g', '25.2g'),
    row('Fat, Total', '7.2g', '17.9g'),
    row('– Saturated', '3.8g', '9.5g'),
    row('Carbohydrate', '12.3g', '30.8g'),
    row('– Sugars', '10.5g', '26.3g'),
    row('Sodium', '48.0mg', '121.0mg'),
  ];

  it('reads columns by key, never the ServingSize (the old silent bug)', () => {
    const n = parse(rows);
    expect(n?.basis).toBe('100g');
    expect(n?.per100).toEqual({
      energyKj: 1740,
      proteinG: 25.2,
      fatTotalG: 17.9,
      fatSaturatedG: 9.5,
      carbohydrateG: 30.8,
      sugarsG: 26.3,
      sodiumMg: 121,
    });
    expect(n?.perServe?.sodiumMg).toBe(48);
  });

  it('uses mL when the serving size is in mL', () => {
    expect(parse([row('Energy', '1kJ', '2kJ', '250.0 ML')])?.basis).toBe('100mL');
  });

  // Live pages (canary, foodish-web#40): Woolworths writes "-" for a nutrient the label
  // doesn't give, and "< 1.0g" for a bound. Neither may sink the rest of the panel.
  it('reads "-" as not stated and "< 1.0g" as no value, keeping the other nutrients', () => {
    const n = parse([...rows, row('Dietary Fibre', '-', '-'), row('Iron', '–', '—')]);
    expect(n?.per100.dietaryFibreG).toBeNull();
    expect(n?.per100.energyKj).toBe(1740);
    const bound = parse([
      row('Energy', '280.0kJ', '1410.0kJ'),
      row('Fat, Total', '< 1.0g', '1.0g'),
    ]);
    expect(bound?.perServe?.fatTotalG).toBeNull();
    expect(bound?.per100.fatTotalG).toBe(1);
  });

  it('returns NOT_STATED for a panel of placeholders only', () => {
    const empty = (Name: string) => ({
      Name,
      Values: { 'Quantity Per Serving': '-', 'Quantity Per 100g / 100mL': '-' },
      ServingSize: null,
      ServingsPerPack: null,
    });
    expect(woolworthsNutritionOf([empty('Energy'), empty('Protein')])).toBe(NOT_STATED);
  });

  it('rejects a panel with per-serve values but only placeholders per 100', () => {
    expect(parse([row('Energy', '696.0kJ', '-'), row('Protein', '10.1g', '-')])).toBeNull();
  });

  it.each([
    ['an unknown column', [{ Name: 'Energy', Values: { 'Quantity Per Pack': '1kJ' } }]],
    ['differing serving sizes', [row('Energy', '1kJ', '2kJ'), row('Protein', '1g', '2g', '30 G')]],
    ['an unmappable unit', [row('Protein', '1g', '2 oz')]],
    ['no serving size to tell g from mL', [row('Energy', '1kJ', '2kJ', '')]],
    ['rows without Values', [{ Name: 'Energy', ServingSize: '40 G' }]],
  ])('rejects %s', (_, input) => {
    expect(parse(input)).toBeNull();
  });
});
