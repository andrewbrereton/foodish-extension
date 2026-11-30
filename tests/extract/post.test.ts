import { describe, expect, it } from 'vitest';
import {
  lowercase,
  number,
  nutritionOf,
  packSizeOf,
  splitComma,
  splitLines,
  stripHtml,
  trim,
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
    ['approx. 500g', null],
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
    const text = 'Serving size\t100g\nEnergy\t555kJ\t3700kJ\nFat, total\t15g\t100g\nSugars\t0g\t0g';
    const n = nutritionOf(text);
    expect(n?.per100.energyKj).toBe(3700);
    expect(n?.per100.fatTotalG).toBe(100);
    expect(n?.perServe?.fatTotalG).toBe(15);
  });

  it('assumes the FSANZ layout (serve, then 100) without a header', () => {
    const text = 'Energy\t540kJ\t1800kJ\nSodium\t0.03g\t0.1g\nCarbohydrate\t18g\t60g';
    const n = nutritionOf(text);
    expect(n?.per100.energyKj).toBe(1800);
    expect(n?.per100.sodiumMg).toBe(100);
    expect(n?.perServe?.sodiumMg).toBe(30);
    expect(n?.per100.carbohydrateG).toBe(60);
    expect(n?.per100.proteinG).toBeNull();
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
      { name: 'Energy', serve: '100 kJ', per100: '400 kJ' },
      { name: 'Protein', serve: '1 g', per100: '4 g' },
    ]);
    expect(n?.per100.energyKj).toBe(400);
    expect(n?.perServe?.proteinG).toBe(1);
  });

  it('never converts kcal-only energy (unknown stays unknown)', () => {
    const n = nutritionOf([
      ['Energy', '100 Cal', '400 Cal'],
      ['Protein', '1g', '4g'],
    ]);
    expect(n?.per100.energyKj).toBeNull();
  });

  it('returns null when nothing is recognised', () => {
    expect(nutritionOf('Hello\nWorld')).toBeNull();
    expect(nutritionOf(42)).toBeNull();
    expect(nutritionOf([])).toBeNull();
  });
});
