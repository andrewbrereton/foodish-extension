// @vitest-environment happy-dom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SnapshotRecord } from '../../src/contract';
import type { FieldValues } from '../../src/extract';
import { withDefaults } from '../../src/score';
import { formatDate, statusText } from '../../src/ui/panel/copy';
import { buildPanelModel, dataStatus } from '../../src/ui/panel/model';
import { announceText, Panel } from '../../src/ui/panel/Panel';
import { PANEL_CSS } from '../../src/ui/panel/styles';

const NUTRITION: FieldValues['nutrition'] = {
  basis: '100g',
  per100: {
    energyKj: 1800,
    proteinG: 7,
    fatTotalG: 15,
    fatSaturatedG: 3,
    carbohydrateG: 60,
    sugarsG: 20,
    dietaryFibreG: 5,
    sodiumMg: 100,
  },
  perServe: {
    energyKj: 540,
    proteinG: 2.1,
    fatTotalG: 4.5,
    fatSaturatedG: 0.9,
    carbohydrateG: 18,
    sugarsG: 6,
    dietaryFibreG: 1.5,
    sodiumMg: 30,
  },
};

const FIELDS: FieldValues = {
  name: 'Example Lollies',
  ingredients: 'Sugar, Glucose Syrup, Food Acid (296), Colour (171), Flavour',
  nutrition: NUTRITION,
  servingSize: { value: 30, unit: 'g' },
  hsr: 1.5,
};

const record = (over: Partial<SnapshotRecord> = {}) =>
  ({ status: 'confirmed', confirmedAt: '2026-12-03T01:00:00+10:00', ...over }) as SnapshotRecord;

let container: HTMLElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
});

afterEach(() => {
  render(null, container);
  container.remove();
});

function show(fields: FieldValues, opts: { watchlist?: string[]; floating?: boolean } = {}) {
  const model = buildPanelModel(
    fields,
    record(),
    withDefaults({ watchlist: opts.watchlist ?? [] }),
  );
  act(() => {
    render(<Panel model={model} floating={opts.floating} />, container);
  });
  return model;
}

const $ = <E extends Element = HTMLElement>(sel: string) => container.querySelector<E>(sel);
const $$ = (sel: string) => [...container.querySelectorAll<HTMLElement>(sel)];
const text = (sel: string) => $(sel)?.textContent?.replace(/\s+/g, ' ').trim();
const additiveButton = (ins: string) =>
  $$('button.additive').find((b) => b.textContent?.includes(ins)) as HTMLButtonElement;

describe('data status', () => {
  it.each([
    [record(), 'Confirmed 3 Dec 2026'],
    [record({ status: 'unconfirmed', confirmedAt: null }), 'Unconfirmed'],
    [record({ status: 'pending' }), 'Confirmed 3 Dec 2026, update unconfirmed'],
    [record({ status: 'pending', confirmedAt: null }), 'Unconfirmed'],
    [null, 'Not yet in Foodish'],
    ['unavailable' as const, 'Foodish data unavailable'],
  ])('%#: %s', (r, expected) => {
    expect(statusText(dataStatus(r))).toBe(expected);
  });

  it('formats dates in Australia/Brisbane time', () => {
    expect(formatDate('2026-12-02T15:30:00Z')).toBe('3 Dec 2026');
  });
});

describe('unknown state', () => {
  it('shows grey, unknown processing level and missing sections when nothing was extracted', () => {
    const model = buildPanelModel({}, null, withDefaults());
    act(() => {
      render(<Panel model={model} />, container);
    });
    expect(model.nova.group).toBeNull();
    expect(text('.nova')).toBe('Processing level unknown');
    expect($('.chip')?.dataset.colour).toBe('grey');
    expect(text('.chip')).toBe('Ingredients unknown');
    expect($('.chip svg')).not.toBeNull(); // a shape, not colour alone
    expect(text('.status')).toBe('Not yet in Foodish');
    expect(container.textContent).toContain(
      'Ingredients not found on this page. Processing level unknown.',
    );
    expect(container.textContent).toContain('Nutrition information not found on this page');
    expect(text('.footer')).toBe('Always check the pack. Products change.');
    expect($('table')).toBeNull();
  });

  it('does not call a fresh-category product (NOVA 1, no list) unknown', () => {
    const model = buildPanelModel({ categoryPath: ['Fruit & Veg', 'Fruit'] }, null, withDefaults());
    act(() => {
      render(<Panel model={model} />, container);
    });
    expect(model.nova.group).toBe(1);
    expect(container.textContent).toContain('Ingredients not found on this page.');
    expect(container.textContent).not.toContain('Processing level unknown');
  });

  it('shows an unreadable list as text, still unknown, never green', () => {
    const model = buildPanelModel({ ingredients: 'See pack (for details' }, null, withDefaults());
    act(() => {
      render(<Panel model={model} />, container);
    });
    expect(model.colour.colour).toBe('grey');
    expect(container.textContent).toContain('could not read this ingredient list');
    expect(text('.ingredients.raw')).toBe('See pack (for details');
  });

  it('says the watch-list could not be checked when the list is unknown', () => {
    const model = buildPanelModel({}, null, withDefaults({ watchlist: ['171'] }));
    act(() => {
      render(<Panel model={model} />, container);
    });
    expect(text('.alert')).toContain('could not be checked');
  });
});

describe('header and content', () => {
  it('shows the NOVA level in words, the colour with a label, and the status', () => {
    show(FIELDS);
    expect(text('.nova')).toBe('Ultra-processed (NOVA 4)');
    expect($('.chip')?.dataset.colour).toBe('amber');
    expect(text('.chip')).toBe('No flagged additives');
    expect(text('.status')).toBe('Confirmed 3 Dec 2026');
    expect($('.unassessed')).toBeNull();
    expect($('.tag-unassessed')).toBeNull();
  });

  it('gives the colour chip the reason for the colour, not the NOVA group again', () => {
    show({ ingredients: 'Water, Sugar, Thickeners (412, 415), Salt' });
    expect(text('.nova')).toBe('Ultra-processed (NOVA 4)');
    expect(text('.chip')).toBe('2 additives at level 2');
    show({ ingredients: 'Sugar, Colour (171)' }, { watchlist: ['171'] });
    expect($('.chip')?.dataset.colour).toBe('red');
    expect(text('.chip')).toBe('On your watch-list');
  });

  it('highlights additives and UPF markers with text tags', () => {
    show(FIELDS);
    expect(text('.ingredients')).toContain('Food Acid (296additive INS)');
    expect(additiveButton('171')).toBeDefined();
    const upf = $$('.tag-upf').filter((t) => !t.closest('.legend'));
    expect(upf.length).toBeGreaterThan(0);
    expect(upf.map((t) => t.closest('.token')?.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining('Flavour')]),
    );
  });

  it('shows the nutrition table per 100 g and per serve, and the HSR', () => {
    show(FIELDS);
    const headers = $$('thead th').map((th) => th.textContent?.trim());
    expect(headers).toEqual(['Nutrient', 'Per 100 g', 'Per serve (30 g)']);
    const energy = $$('tbody tr')[0];
    expect(energy?.textContent?.replace(/\s+/g, ' ')).toBe('Energy1,800 kJ540 kJ');
    expect(text('.hsr')).toContain('Health Star Rating: 1.5 out of 5');
  });

  it('renders page text as text, never as markup', () => {
    show({ ingredients: 'Sugar, <img src=x onerror=alert(1)>Salt' });
    expect($('img')).toBeNull();
  });
});

describe('canary markers', () => {
  it('marks identity and what was extracted on the panel root, with no page text', () => {
    show({ ...FIELDS, sku: '1234567', gtin: '9300000000002' });
    expect($('section.panel')?.dataset).toMatchObject({
      foodishSku: '1234567',
      foodishGtin: '9300000000002',
      foodishName: 'found',
      foodishIngredients: 'parsed',
      foodishNutrition: '100g',
      foodishNutritionPer100: '8',
    });
  });

  it('marks an unreadable list as unparsed and missing fields as missing', () => {
    show({ ingredients: 'See pack (for details' });
    expect($('section.panel')?.dataset.foodishIngredients).toBe('unparsed');
    expect($('section.panel')?.dataset.foodishNutrition).toBe('missing');
    expect($('section.panel')?.dataset.foodishName).toBe('missing');
    expect($('[data-foodish-sku]')).toBeNull();
  });
});

describe('watch-list', () => {
  it('lists watch-list hits first in the body', () => {
    const model = show(FIELDS, { watchlist: ['E171'] });
    expect(model.colour.colour).toBe('red');
    const body = $('#foodish-panel-body');
    expect(body?.firstElementChild?.className).toBe('alerts');
    expect(text('.alert')).toMatch(/^! ?Contains Titanium dioxide \(171\) — on your watch-list$/);
  });

  it('shows no alerts when nothing matches', () => {
    show(FIELDS, { watchlist: ['102'] });
    expect($('.alerts')).toBeNull();
  });
});

describe('additive card', () => {
  it('opens with name, number, function, evidence level, badges and a link', () => {
    show(FIELDS);
    const button = additiveButton('296');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    act(() => button.click());
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const card = $('.card');
    expect(card).not.toBeNull();
    expect(text('.card h4')).toBe('Malic acid INS 296');
    expect(card?.textContent).toContain('Function: Adds sourness and controls acidity.');
    expect(card?.textContent).toMatch(/Evidence level \d of 3: /);
    const badges = $$('.card .badge').map((b) => b.textContent?.replace(/^\S+ /, ''));
    expect(badges).toEqual(expect.arrayContaining([expect.stringMatching(/^FSANZ: /)]));
    expect(badges.some((b) => b?.startsWith('EFSA: '))).toBe(true);
    expect(badges.some((b) => b?.startsWith('FDA: '))).toBe(true);
    const link = $<HTMLAnchorElement>('.card a');
    expect(link?.getAttribute('href')).toBe('https://foodish.fyi/additives/296');
    expect(link?.textContent).toContain('Read more');
    expect(text('.card .sources')).toBe(
      'Compiled from public sources. Not reviewed by a nutrition professional.',
    );
  });

  it('shows regulatory differences as separate badges', () => {
    show(FIELDS);
    act(() => additiveButton('171').click());
    const badges = $$('.card .badge').map((b) => b.textContent);
    expect(badges).toContain('✕ EFSA: Not permitted');
    expect(badges).toContain('✓ FSANZ: Permitted');
  });

  it('says so when an additive has no evidence entry', () => {
    show({ ingredients: 'Sugar, Colour (153)' });
    act(() => additiveButton('153').click());
    expect(text('.card h4')).toContain('INS 153');
    expect($('.card')?.textContent).toContain('Not yet assessed.');
    expect($('.card')?.textContent).toContain('no evidence entry');
    expect($('.card')?.textContent).toContain('does not affect the colour');
    expect($('.card a')).toBeNull();
  });

  it('marks additives not yet assessed in the list and the summary, not in the colour', () => {
    // 153 has no evidence entry; 296 has one. Neither is flagged.
    show({ ingredients: 'Water, Colour (153), Food Acid (296)' });
    expect(text('.unassessed')).toBe('1 additive not yet assessed');
    expect(text('.chip')).toBe('No flagged additives');
    const tags = $$('.tag-unassessed');
    expect(tags).toHaveLength(1);
    expect(tags[0]?.textContent).toBe('Not yet assessed');
    expect(tags[0]?.closest('button.additive')?.textContent).toMatch(/^153/);
  });

  it('counts additive-like names with no entry as not yet assessed (#70)', () => {
    // A mineral salt name and an "-ic acid" name with no entry; the repeat is counted once.
    show({ ingredients: 'Apples, Magnesium Sulphate, Succinic Acid, magnesium sulphate' });
    expect(text('.unassessed')).toBe('2 additives not yet assessed');
    expect(text('.nova')).toBe('Processed (NOVA 3)');
    expect(text('.chip')).toBe('No flagged additives');
    const tags = $$('.tag-unassessed');
    expect(tags.map((t) => t.parentElement?.textContent)).toEqual([
      'Magnesium SulphateNot yet assessed',
      'Succinic AcidNot yet assessed',
      'magnesium sulphateNot yet assessed',
    ]);
    // A name has no INS number, so it is not a button and opens no card.
    expect(tags[0]?.closest('button')).toBeNull();
  });

  it('lists not-yet-assessed additives in label order, once each', () => {
    const m = buildPanelModel(
      { ingredients: 'Succinic Acid, Colour (153), Water, Colour (153), SUCCINIC ACID' },
      null,
      withDefaults(),
    );
    expect(m.unassessed).toEqual([
      { name: 'Succinic Acid', ins: null },
      { name: '153', ins: '153' },
    ]);
  });
});

describe('keyboard', () => {
  const press = (el: Element, key: string) =>
    act(() => {
      el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });

  it('uses native buttons and links only, so Tab, Enter and Space work', () => {
    show(FIELDS);
    act(() => additiveButton('296').click());
    const focusable = $$('button, a, [tabindex]');
    for (const el of focusable) {
      expect(['BUTTON', 'A', 'H4']).toContain(el.tagName);
      if (el.tagName === 'H4') expect(el.getAttribute('tabindex')).toBe('-1');
      else expect(el.getAttribute('tabindex')).toBeNull();
    }
    expect($$('button').every((b) => b.getAttribute('type') === 'button')).toBe(true);
  });

  it('collapses and expands from the header button', () => {
    show(FIELDS);
    const toggle = $<HTMLButtonElement>('button.toggle') as HTMLButtonElement;
    const body = $('#foodish-panel-body') as HTMLElement;
    expect(toggle.getAttribute('aria-controls')).toBe('foodish-panel-body');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    act(() => toggle.click());
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(body.hidden).toBe(true);
    act(() => toggle.click());
    expect(body.hidden).toBe(false);
  });

  it('starts collapsed as a floating tab', () => {
    show(FIELDS, { floating: true });
    expect($('.panel')?.classList.contains('floating')).toBe(true);
    expect($('button.toggle')?.getAttribute('aria-expanded')).toBe('false');
    expect(($('#foodish-panel-body') as HTMLElement).hidden).toBe(true);
  });

  it('moves focus into the card, and Esc closes it and returns focus', () => {
    show(FIELDS);
    const button = additiveButton('296');
    button.focus();
    act(() => button.click());
    const heading = $('.card h4');
    expect(container.ownerDocument.activeElement).toBe(heading);
    press(heading as Element, 'Escape');
    expect($('.card')).toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(container.ownerDocument.activeElement).toBe(button);
  });

  it('closes the card with its Close button', () => {
    show(FIELDS);
    act(() => additiveButton('171').click());
    act(() => $<HTMLButtonElement>('.card button.close')?.click());
    expect($('.card')).toBeNull();
  });

  it('ignores Esc when no card is open', () => {
    show(FIELDS);
    press($('button.toggle') as Element, 'Escape');
    expect($('button.toggle')?.getAttribute('aria-expanded')).toBe('true');
  });
});

describe('screen readers', () => {
  it('announces the result in a polite live region filled after it is rendered', async () => {
    show(FIELDS, { watchlist: ['171'] });
    const region = $('[role="status"]');
    expect(region).not.toBeNull();
    // Empty at first: a live region announces changes, not its initial content.
    expect(region?.textContent).toBe('');
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(region?.textContent).toMatch(
      /^Foodish: Ultra-processed \(NOVA 4\)\. .+\. Confirmed 3 Dec 2026\. 1 watch-list match\.$/,
    );
  });

  it('says unknown when nothing was extracted', () => {
    expect(announceText(buildPanelModel({}, record(), withDefaults()))).toBe(
      'Foodish: Processing level unknown. Ingredients unknown. Confirmed 3 Dec 2026.',
    );
  });
});

describe('no innerHTML (AGENTS.md non-negotiable 6)', () => {
  const root = join(__dirname, '../..');
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? files(path) : [path];
    });

  it.each(['src/ui', 'entrypoints'])('%s never sets HTML from strings', (dir) => {
    const offenders = files(join(root, dir))
      .filter((f) => /\.(ts|tsx)$/.test(f))
      .filter((f) =>
        /innerHTML|outerHTML|dangerouslySetInnerHTML|insertAdjacentHTML/.test(
          readFileSync(f, 'utf8'),
        ),
      );
    expect(offenders).toEqual([]);
  });
});

describe('panel font sizes (#75)', () => {
  it('sets a "medium" base on the shadow host and sizes text in em, never px or rem', () => {
    expect(PANEL_CSS).toMatch(/:host\s*\{[^}]*font-size:\s*medium/);
    const sizes = [...PANEL_CSS.matchAll(/font-size:\s*([^;]+);/g)].map((m) => (m[1] ?? '').trim());
    expect(sizes.length).toBeGreaterThan(5);
    expect(
      sizes.filter((v) => v !== 'medium' && !/^(\d*\.?\d+em|calc\(\d+em \/ \d+\))$/.test(v)),
    ).toEqual([]);
  });
});
