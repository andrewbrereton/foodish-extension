import { describe, expect, it } from 'vitest';
import { parseIngredients } from '@/src/parse';
import {
  additivesIn,
  classifyNova,
  colourFor,
  DEFAULT_SETTINGS,
  type FoundAdditive,
  type NovaGroup,
  watchlistHits,
  withDefaults,
} from '@/src/score';

const add = (ins: string, level: FoundAdditive['level'], name = ins): FoundAdditive => ({
  ins,
  name,
  level,
});
const colour = (
  group: NovaGroup | null,
  additives: FoundAdditive[] = [],
  hits: FoundAdditive[] = [],
  settings = DEFAULT_SETTINGS,
) => colourFor({ nova: { group }, additives, watchlistHits: hits }, settings);

/** End to end: text → parse → NOVA → colour. */
function score(text: string | null, settings = DEFAULT_SETTINGS) {
  const parsed = parseIngredients(text);
  const nova = classifyNova(parsed, { ingredientsIsImage: false, categoryPath: [] });
  const additives = additivesIn(parsed);
  return colourFor(
    { nova, additives, watchlistHits: watchlistHits(additives, settings.watchlist) },
    settings,
  );
}

describe('colourFor (defaults)', () => {
  it.each<[string, NovaGroup | null, FoundAdditive[], string, string]>([
    ['NOVA 1, no additives', 1, [], 'green', 'No flagged additives'],
    ['NOVA 3 with a level-1 additive', 3, [add('171', 1)], 'green', 'No flagged additives'],
    ['NOVA 3 with an unassessed additive', 3, [add('999', null)], 'green', 'No flagged additives'],
    ['NOVA 4', 4, [], 'amber', 'No flagged additives'],
    ['NOVA 3 with a level-2 additive', 3, [add('471', 2)], 'amber', '1 additive at level 2'],
    ['NOVA 4, two level-2', 4, [add('412', 2), add('415', 2)], 'amber', '2 additives at level 2'],
    ['a level-3 additive', 3, [add('466', 3)], 'red', '1 additive at level 3'],
    [
      'NOVA 4, level 3 and level 2',
      4,
      [add('471', 2), add('466', 3), add('407', 3)],
      'red',
      '2 additives at level 3',
    ],
    ['unknown', null, [], 'grey', 'Ingredients unknown'],
  ])('%s → %s', (_label, group, additives, expected, label) => {
    const r = colour(group, additives);
    expect(r.colour).toBe(expected);
    expect(r.label).toBe(label);
    expect(r.reasons.length).toBeGreaterThan(0);
  });

  it('a watch-list hit is red, even on NOVA 1', () => {
    const r = colour(1, [add('102', 0, 'Tartrazine')], [add('102', 0, 'Tartrazine')]);
    expect(r).toMatchObject({ colour: 'red', label: 'On your watch-list' });
    expect(r.reasons[0]).toEqual({
      kind: 'watchlist',
      text: 'On your watch-list: Tartrazine (102)',
      ins: '102',
    });
  });

  it('unknown is grey, with a note when the watch-list could not be checked', () => {
    expect(colour(null).reasons.some((r) => r.kind === 'note')).toBe(false);
    const r = colour(null, [], [], withDefaults({ watchlist: ['102'] }));
    expect(r.colour).toBe('grey');
    expect(r.reasons).toContainEqual({ kind: 'note', text: 'Watch-list could not be checked' });
  });
});

describe('colourFor (threshold overrides)', () => {
  it('nova4IsAmber: false lets NOVA 4 with no flagged additive be green', () => {
    expect(colour(4, [], [], withDefaults({ nova4IsAmber: false }))).toMatchObject({
      colour: 'green',
      label: 'No flagged additives',
    });
  });

  it('amberLevel: 1 makes a level-1 additive amber', () => {
    expect(colour(3, [add('171', 1)], [], withDefaults({ amberLevel: 1 })).colour).toBe('amber');
  });

  it('redLevel: 2 makes a level-2 additive red', () => {
    expect(colour(3, [add('471', 2)], [], withDefaults({ redLevel: 2 })).colour).toBe('red');
  });

  it('amberLevel: 3 makes a level-2 additive green on NOVA 3', () => {
    expect(colour(3, [add('471', 2)], [], withDefaults({ amberLevel: 3 })).colour).toBe('green');
  });
});

describe('end to end', () => {
  it('Snack HQ worked example is amber, "NOVA 4"', () => {
    const r = score(
      'Fruit (40%) (Dates, Raspberry Pieces), Soy Protein Isolate, Almonds (10%), Hydrolysed Collagen, Chicory Root Fibre, Natural Flavour, Emulsifiers (Soy Lecithin), Acidity Regulator (Malic Acid)',
    );
    expect(r).toMatchObject({ colour: 'amber', label: 'No flagged additives' });
  });

  it('a level-3 additive from additives.yaml is red', () => {
    expect(score('Water, Thickener (466)').colour).toBe('red');
  });

  it.each([
    ['empty', null],
    ['truncated', 'Wheat Flour, Sugar, Read more'],
    ['unbalanced', 'Wheat Flour (Sugar'],
  ])('unparsed (%s) is grey', (_label, text) => {
    expect(score(text).colour).toBe('grey');
  });

  it('image-only is grey', () => {
    const nova = classifyNova(parseIngredients(null), {
      ingredientsIsImage: true,
      categoryPath: ['Fruit & Veg', 'Fruit'],
    });
    expect(colourFor({ nova, additives: [], watchlistHits: [] }, DEFAULT_SETTINGS).colour).toBe(
      'grey',
    );
  });

  it('image-only stays grey with a note, even if parsed text has a watch-list hit', () => {
    const settings = withDefaults({ watchlist: ['102'] });
    const parsed = parseIngredients('Sugar, Colour (102)');
    const nova = classifyNova(parsed, { ingredientsIsImage: true, categoryPath: [] });
    const additives = additivesIn(parsed);
    const hits = watchlistHits(additives, settings.watchlist);
    expect(hits).toHaveLength(1);
    const r = colourFor({ nova, additives, watchlistHits: hits }, settings);
    expect(r).toMatchObject({ colour: 'grey', label: 'Ingredients unknown' });
    expect(r.reasons).toContainEqual({ kind: 'note', text: 'Watch-list could not be checked' });
  });

  it('truncated list with a watch-list is grey with a note', () => {
    const r = score('Sugar, Colour (102), Read more', withDefaults({ watchlist: ['102'] }));
    expect(r.colour).toBe('grey');
    expect(r.reasons).toContainEqual({ kind: 'note', text: 'Watch-list could not be checked' });
  });

  it('a watch-list hit is red, matching E-numbers and plain numbers', () => {
    const settings = withDefaults({ watchlist: ['E296'] });
    const r = score('Apples, Food Acid (296)', settings);
    expect(r.colour).toBe('red');
    expect(r.reasons[0]?.ins).toBe('296');
    expect(score('Apples', settings).colour).toBe('green');
  });
});
