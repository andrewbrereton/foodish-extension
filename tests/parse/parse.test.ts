import { describe, expect, it } from 'vitest';
import { type IngredientToken, type ParsedIngredients, parseIngredients } from '@/src/parse';
import { cases, type ParseCase } from './cases';

function walk(tokens: IngredientToken[], visit: (t: IngredientToken) => void) {
  for (const t of tokens) {
    visit(t);
    if (t.children) walk(t.children, visit);
  }
}

/** Reduce a parse to the fields a case checks. */
function summarise(p: ParsedIngredients, c: ParseCase): Partial<ParseCase> {
  const additives: string[] = [];
  const entries: string[] = [];
  const classes: string[] = [];
  const markers: string[] = [];
  const percents: Record<string, number> = {};
  const children: Record<string, string[]> = {};
  const fortificants: string[] = [];
  walk(p.ingredients, (t) => {
    if (t.additive) additives.push(`${t.additive.ins}:${t.additive.declaredAs}`);
    if (t.additive?.entry) entries.push(t.additive.ins);
    if (t.classLabel) classes.push(t.classLabel);
    if (t.fortificant) fortificants.push(t.text);
    if (t.novaMarker && !markers.includes(t.novaMarker.id)) markers.push(t.novaMarker.id);
    if (t.percent !== undefined && !(t.text in percents)) percents[t.text] = t.percent;
    if (t.children && !(t.text in children)) children[t.text] = t.children.map((k) => k.text);
  });
  const uncounted = [...new Set(p.uncountedMarkers.map((m) => m.id))];
  const all: Partial<ParseCase> = {
    top: p.ingredients.map((t) => t.text),
    additives,
    entries,
    classes,
    markers,
    uncounted,
    contains: p.contains,
    mayContain: p.mayContain,
    unresolved: p.unresolvedAdditiveLike,
    notes: p.notes,
    fortificants,
  };
  const picked: Partial<ParseCase> = {};
  for (const key of Object.keys(all) as (keyof typeof all)[]) {
    if (c[key] !== undefined) Object.assign(picked, { [key]: all[key] });
  }
  if (c.percents) picked.percents = pick(percents, Object.keys(c.percents));
  if (c.children) picked.children = pick(children, Object.keys(c.children));
  return picked;
}

function pick<T>(record: Record<string, T>, keys: string[]): Record<string, T> {
  return Object.fromEntries(keys.map((k) => [k, record[k] as T]));
}

describe('parseIngredients: label table', () => {
  it('has at least 50 cases', () => {
    expect(cases.length).toBeGreaterThanOrEqual(50);
  });

  it.each(cases.map((c) => [c.label, c] as const))('%s', (_label, c) => {
    const result = parseIngredients(c.input);
    if (c.reason) {
      expect(result).toEqual({ status: 'unparsed', reason: c.reason });
      return;
    }
    expect(result.status).toBe('parsed');
    if (result.status !== 'parsed') return;
    const { label: _l, input: _i, reason: _r, ...expected } = c;
    expect(summarise(result, c)).toEqual(expected);
  });
});

describe('parseIngredients: token shape', () => {
  it('builds the Snack HQ tree', () => {
    const result = parseIngredients(
      'Fruit (40%) (Dates, Raspberry Pieces), Emulsifiers (Soy Lecithin), Acidity Regulator (Malic Acid)',
    );
    expect(result.status).toBe('parsed');
    if (result.status !== 'parsed') return;
    const [fruit, emulsifiers, acidity] = result.ingredients;
    expect(fruit).toEqual({
      text: 'Fruit',
      percent: 40,
      children: [{ text: 'Dates' }, { text: 'Raspberry Pieces' }],
    });
    expect(emulsifiers).toMatchObject({
      text: 'Emulsifiers',
      classLabel: 'emulsifier',
      novaMarker: { id: 'emulsifier', group: 4 },
      children: [{ text: 'Soy Lecithin', novaMarker: { id: 'emulsifier', group: 4 } }],
    });
    expect(emulsifiers?.children).toHaveLength(1);
    expect(emulsifiers?.children?.[0]?.additive).toMatchObject({ ins: '322', declaredAs: 'name' });
    expect(acidity?.classLabel).toBe('acidity regulator');
    expect(acidity?.novaMarker).toBeUndefined();
    expect(acidity?.children?.[0]?.additive).toMatchObject({
      ins: '296',
      declaredAs: 'name',
      entry: { ins: '296', names: ['Malic acid'] },
    });
    expect(result.uncountedMarkers).toEqual([
      { id: 'acidity_regulator', group: 3, status: 'not_adopted', text: 'Acidity Regulator' },
      { id: 'acidity_regulator', group: 3, status: 'not_adopted', text: 'Malic Acid' },
    ]);
  });

  it('recognises a number without an evidence entry as an additive', () => {
    const result = parseIngredients('Sugar, Colour (153)');
    if (result.status !== 'parsed') throw new Error('expected parsed');
    expect(result.ingredients[1]?.children?.[0]).toEqual({
      text: '153',
      additive: { ins: '153', entry: null, declaredAs: 'number' },
      novaMarker: { id: 'colour', group: 4 },
    });
  });

  it('keeps describing text under a number without resolving it again', () => {
    const result = parseIngredients('Emulsifier (322 (from soy))');
    if (result.status !== 'parsed') throw new Error('expected parsed');
    const child = result.ingredients[0]?.children?.[0];
    expect(child?.additive).toMatchObject({ ins: '322', declaredAs: 'both' });
    expect(child?.children).toEqual([{ text: 'from soy' }]);
  });

  it('never returns tokens with an unparsed status', () => {
    const result = parseIngredients('Sugar, Emulsifiers (Soy Lecithin, Salt');
    expect(Object.keys(result).sort()).toEqual(['reason', 'status']);
  });
});
