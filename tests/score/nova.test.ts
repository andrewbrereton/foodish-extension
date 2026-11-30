import { describe, expect, it } from 'vitest';
import data from '@/data/fresh-categories.yaml';
import { parseIngredients } from '@/src/parse';
import { classifyNova, freshCategory, type NovaProduct } from '@/src/score';
import { FreshCategoriesFileSchema } from '@/src/score/fresh-categories-schema';

const product = (patch: Partial<NovaProduct> = {}): NovaProduct => ({
  ingredientsIsImage: false,
  categoryPath: ['Pantry', 'Snacks'],
  ...patch,
});
const nova = (text: string | null, patch: Partial<NovaProduct> = {}) =>
  classifyNova(parseIngredients(text), product(patch));

const SNACK_HQ =
  'Fruit (40%) (Dates, Raspberry Pieces), Soy Protein Isolate, Almonds (10%), Hydrolysed Collagen, Chicory Root Fibre, Natural Flavour, Emulsifiers (Soy Lecithin), Acidity Regulator (Malic Acid)';

describe('classifyNova', () => {
  it('Snack HQ worked example: NOVA 4 with the five listed markers', () => {
    const r = nova(SNACK_HQ);
    expect(r.group).toBe(4);
    expect(r.confidence).toBe('derived');
    expect(r.reasons).toEqual([
      { kind: 'marker', text: 'Soy Protein Isolate', markerId: 'protein_isolate' },
      { kind: 'marker', text: 'Hydrolysed Collagen', markerId: 'hydrolysed_protein' },
      { kind: 'marker', text: 'Chicory Root Fibre', markerId: 'isolated_fibre' },
      { kind: 'marker', text: 'Natural Flavour', markerId: 'flavour' },
      { kind: 'marker', text: 'Emulsifiers', markerId: 'emulsifier' },
    ]);
  });

  it.each<[string, string, 1 | 2 | 3 | 4, string[]]>([
    ['one group 1 food', 'Bananas', 1, ['single_ingredient:Bananas']],
    [
      'group 1 foods only',
      'Rolled Oats, Barley',
      1,
      ['whole_foods:Rolled Oats', 'whole_foods:Barley'],
    ],
    [
      'group 1 compound',
      'Fruit (Dates, Apricots)',
      1,
      ['whole_foods:Dates', 'whole_foods:Apricots'],
    ],
    ['group 2 only', 'Extra Virgin Olive Oil', 2, ['culinary:Extra Virgin Olive Oil']],
    ['group 1 + group 2', 'Peanuts, Salt', 3, ['culinary:Salt']],
    ['oil described by its source', 'Vegetable Oil (Canola)', 2, ['culinary:Vegetable Oil']],
    ['group 1 + preservative', 'Apricots, Preservative (220)', 3, ['processed:Preservative']],
    [
      'group 1 + an additive with no marker (rule 4, conservative)',
      'Dates, Apples, Malic Acid',
      3,
      ['processed:Malic Acid'],
    ],
    ['group 1 + a food acid class name', 'Pears, Food Acid (330)', 3, ['processed:Food Acid']],
    ['group 2 + anticaking agent (Table 1)', 'Salt, Anticaking Agent (554)', 2, ['culinary:Salt']],
    [
      'group 1 + group 2 + anticaking agent',
      'Peanuts, Salt, Anticaking Agent (554)',
      3,
      ['processed:Anticaking Agent', 'culinary:Salt'],
    ],
    ['a lone marker', 'Maltodextrin', 4, ['marker:Maltodextrin']],
    ['a marker inside a compound', 'Biscuit (Wheat Flour, Flavour)', 4, ['marker:Flavour']],
  ])('%s', (_label, text, group, reasons) => {
    const r = nova(text);
    expect(r.group).toBe(group);
    expect(r.reasons.map((x) => `${x.kind}:${x.text}`)).toEqual(reasons);
  });

  it('ignores proposed markers for NOVA 4, but does not call them group 1 foods', () => {
    const parsed = parseIngredients('Rolled Oats, Glucose Syrup');
    expect(parsed.status === 'parsed' && parsed.proposedMarkers.map((m) => m.id)).toEqual([
      'glucose_syrup',
    ]);
    const r = classifyNova(parsed, product());
    expect(r.group).toBe(3);
    expect(r.reasons).toEqual([{ kind: 'processed', text: 'Glucose Syrup' }]);
  });

  it('a proposed group 2 marker alone is not NOVA 2', () => {
    const parsed = parseIngredients('Vinegar');
    expect(parsed.status === 'parsed' && parsed.proposedMarkers.map((m) => m.group)).toEqual([2]);
    expect(classifyNova(parsed, product()).group).toBe(3);
  });

  it('never takes a NOVA 4 marker from a class label alone', () => {
    // Humectant is a proposed marker (#31): the class name is parsed, but it is not a marker.
    const r = nova('Apples, Humectant (422)');
    expect(r.group).toBe(3);
    expect(r.reasons.some((x) => x.kind === 'marker')).toBe(false);
  });

  it('a fresh banana with no ingredient list is NOVA 1 by category', () => {
    const r = nova(null, { categoryPath: ['Fruit & Veg', 'Fruit', 'Bananas'] });
    expect(r).toEqual({
      group: 1,
      reasons: [{ kind: 'category', text: 'Bananas' }],
      confidence: 'category',
    });
  });

  it('no ingredient list outside a fresh category is unknown', () => {
    expect(nova(null)).toMatchObject({ group: null, unknown: 'empty' });
    expect(nova('', { categoryPath: undefined })).toMatchObject({ group: null });
  });

  it('image-only is unknown, even in a fresh category', () => {
    const r = nova(null, {
      ingredientsIsImage: true,
      categoryPath: ['Fruit & Vegetables', 'Fruit'],
    });
    expect(r).toMatchObject({ group: null, unknown: 'image_only', reasons: [] });
  });

  it.each([
    ['truncated', 'Wheat Flour, Sugar, Veg…'],
    ['unbalanced_brackets', 'Wheat Flour (Vitamins, Sugar'],
    ['not_an_ingredient_list', 'See packaging for ingredients'],
  ])('unparsed (%s) is unknown, even in a fresh category', (reason, text) => {
    const r = nova(text, { categoryPath: ['Fruit & Veg', 'Fruit'] });
    expect(r).toMatchObject({ group: null, unknown: reason });
  });

  it('a listed ingredient list wins over the category', () => {
    const r = nova('Apples, Sugar', { categoryPath: ['Fruit & Veg', 'Fruit'] });
    expect(r).toMatchObject({ group: 3, confidence: 'derived' });
  });
});

describe('freshCategory', () => {
  it.each<[string[] | undefined, string | null]>([
    [['Fruit & Veg', 'Fruit', 'Bananas'], 'Bananas'],
    [['Home', 'Fruit and Vegetables', 'Vegetables'], 'Vegetables'],
    [['Meat & Seafood', 'Beef & Veal', 'Mince'], 'Mince'],
    [['Meat, Seafood & Deli', 'Poultry', 'Chicken Breast'], 'Chicken Breast'],
    [['Fruit & Veg'], null],
    [['Fruit & Veg', 'Salad Kits'], null],
    [['Meat & Seafood', 'Chicken', 'Crumbed & Marinated'], null],
    [['Meat & Seafood', 'Seafood', 'Smoked Salmon'], null],
    [['Pantry', 'Fruit'], null],
    [[], null],
    [undefined, null],
  ])('%j → %s', (path, expected) => {
    expect(freshCategory(path)).toBe(expected);
  });
});

describe('data/fresh-categories.yaml', () => {
  it('matches the schema', () => {
    const result = FreshCategoriesFileSchema.safeParse(data);
    expect(result.success ? [] : result.error.issues).toEqual([]);
  });

  it('rejects a duplicate id and an upper-case exclude term', () => {
    const file = data as { paths: unknown[]; exclude_terms: string[] };
    const first = file.paths[0];
    expect(FreshCategoriesFileSchema.safeParse({ ...file, paths: [first, first] }).success).toBe(
      false,
    );
    expect(FreshCategoriesFileSchema.safeParse({ ...file, exclude_terms: ['Kit'] }).success).toBe(
      false,
    );
  });
});
