/**
 * Regression tests on the ingredient lists in the real retailer fixtures
 * (tests/fixtures/<retailer>/product/<name>/expected.json): the #39 changes
 * (preambles, fortificants, marker reporting) must not change how these parse,
 * beyond marking the enriched flour's vitamins as fortificants.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type IngredientToken, type ParsedIngredients, parseIngredients } from '@/src/parse';
import { classifyNova } from '@/src/score';

const ROOT = join(__dirname, '../fixtures');

function fixture(path: string): ParsedIngredients {
  const parsed = parseIngredients(rawOf(path));
  if (parsed.status !== 'parsed') throw new Error(`${path}: ${parsed.reason}`);
  return parsed;
}

function all(tokens: IngredientToken[]): IngredientToken[] {
  return tokens.flatMap((t) => [t, ...all(t.children ?? [])]);
}

const product = { ingredientsIsImage: false, categoryPath: [] };

function rawOf(path: string): string {
  return (
    JSON.parse(readFileSync(join(ROOT, path, 'expected.json'), 'utf8')) as {
      ingredientsRaw: string;
    }
  ).ingredientsRaw;
}

const ARANCINI = 'coles/product/1422700-arancini-out-of-stock';

describe('real fixtures', () => {
  it('Coles arancini: a mismatched bracket on the label keeps it unknown, preamble or not', () => {
    // "Buckwheat Crumb (… Parsley Flake]" opens with "(" and closes with "]".
    const raw = rawOf(ARANCINI);
    expect(parseIngredients(raw)).toEqual({ status: 'unparsed', reason: 'unbalanced_brackets' });
    expect(
      parseIngredients(`Made in Australia from at least 90% Australian ingredients. ${raw}`),
    ).toEqual({ status: 'unparsed', reason: 'unbalanced_brackets' });
  });

  it('Coles arancini (balanced part): enriched flour vitamins are fortificants; NOVA 4', () => {
    // The real list up to the "Crumb" compound, which holds the mismatched bracket.
    const raw = rawOf(ARANCINI);
    const head = raw.slice(0, raw.indexOf(', Crumb ['));
    const p = parseIngredients(head);
    if (p.status !== 'parsed') throw new Error(p.reason);
    expect(p.ingredients.map((t) => t.text)).toEqual([
      'Rice Mixture',
      'Cacio e Pepe Sauce',
      'Batter',
    ]);
    const flours = all(p.ingredients).filter((t) => t.text === 'Wheat Flour');
    expect(flours).toHaveLength(2);
    for (const f of flours) {
      expect(f.fortificant).toBeUndefined();
      expect(f.children?.map((c) => [c.text, c.fortificant])).toEqual([
        ['Thiamin', true],
        ['Folic Acid', true],
      ]);
    }
    expect(all(p.ingredients).filter((t) => t.fortificant)).toHaveLength(4);
    expect(p.notes).toEqual([]);
    const nova = classifyNova(p, product);
    expect(nova.group).toBe(4);
    const prefixed = parseIngredients(
      `Made in Australia from at least 90% Australian ingredients. ${head}`,
    );
    expect(prefixed.status === 'parsed' && prefixed.notes).toEqual([
      'Made in Australia from at least 90% Australian ingredients',
    ]);
    expect(prefixed.status === 'parsed' && prefixed.ingredients).toEqual(p.ingredients);
  });

  it('Coles garlic bread: no preamble, no fortificant, NOVA 4', () => {
    const p = fixture('coles/product/1839540-pickers-garlic-bread-dippers');
    expect(p.notes).toEqual([]);
    expect(all(p.ingredients).some((t) => t.fortificant)).toBe(false);
    expect(p.ingredients[0]?.text).toBe('Processed Cheese');
    expect(classifyNova(p, product).group).toBe(4);
  });

  it('Woolworths Snack HQ bar: unchanged, NOVA 4', () => {
    const p = fixture('woolworths/product/6094113-snack-hq-fruit-bar');
    expect(p.notes).toEqual([]);
    expect(all(p.ingredients).some((t) => t.fortificant)).toBe(false);
    expect(p.ingredients[0]?.text).toBe('Dark Chocolate');
    expect(classifyNova(p, product).group).toBe(4);
  });
});
