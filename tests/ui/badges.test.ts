// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import bundled from '../../data/extract-rules.json';
import type { Retailer, SnapshotRecord } from '../../src/contract';
import type { PageSnapshot } from '../../src/extract';
import { itemSelectors, readItemFields } from '../../src/extract';
import { ExtractRules, type ExtractRulesInput } from '../../src/extract/rules-schema';
import { withDefaults } from '../../src/score';
import {
  BADGE_TAG,
  badgeModel,
  createBadge,
  createListBadges,
  type ListBadgeDeps,
  PROCESSED_ATTR,
  placeBadge,
  removeBadge,
  updateBadge,
} from '../../src/ui/badges';
import { buildPanelModel } from '../../src/ui/panel/model';
import { record } from '../store/fixtures';

const FIXTURES = join(__dirname, '../fixtures');
const LIST: Record<Retailer, string> = {
  coles: 'coles/list/search-muesli-bar',
  woolworths: 'woolworths/list/search-muesli-bar',
};

/** Load a fixture's body into the live test document (so MutationObserver sees changes). */
function loadIntoDocument(file: string) {
  const parsed = new DOMParser().parseFromString(readFileSync(file, 'utf8'), 'text/html');
  document.body.replaceChildren(
    ...[...parsed.body.childNodes].map((n) => document.importNode(n, true)),
  );
}

/** The bundled badge anchors, checked live on 2026-12-01. */
const ANCHOR = {
  coles: { selector: '[class*="ProductTileImageWrapper"]', position: 'top-right' },
  woolworths: {
    selector: '[class*="product-tile_component_image-container"]',
    position: 'bottom-right',
  },
} as const;

const expectedSkus = (retailer: Retailer): string[] =>
  (
    JSON.parse(readFileSync(join(FIXTURES, LIST[retailer], 'expected.json'), 'utf8')) as {
      items: { sku: string }[];
    }
  ).items.map((i) => i.sku);

const listPage = (retailer: Retailer): PageSnapshot => ({ page: { retailer, pageType: 'list' } });

/** Let pending MutationObserver callbacks run. */
const tick = () => new Promise((r) => setTimeout(r, 0));

function rec(key: string, ingredientsRaw: string | null, extra: Partial<SnapshotRecord> = {}) {
  return record(2, { key, ingredientsRaw, ...extra });
}

function badgeOf(tile: Element) {
  const host = tile.querySelector<HTMLElement>(BADGE_TAG);
  const badge = host?.shadowRoot?.querySelector<HTMLElement>('.badge') ?? null;
  return { host, badge };
}

let lookups: string[][];
function deps(
  retailer: Retailer,
  db: Record<string, SnapshotRecord>,
  over: Partial<ListBadgeDeps> = {},
): Partial<ListBadgeDeps> {
  return {
    doc: document,
    lookupMany: async (r, skus) => {
      expect(r).toBe(retailer);
      lookups.push(skus);
      return skus.map((s) => db[`${retailer}:${s}`] ?? null);
    },
    getSettings: async () => withDefaults(),
    watchSettings: () => () => {},
    debounceMs: 0,
    maxWaitMs: 0,
    ...over,
  };
}

beforeEach(() => {
  lookups = [];
  document.body.replaceChildren();
});

afterEach(() => {
  document.body.replaceChildren();
});

describe('badge model', () => {
  const settings = withDefaults();
  it.each([
    ['green', 'Rolled Oats (100%).', 'NOVA 1 · No flagged additives'],
    [
      'amber',
      'Wheat Flour, Sugar, Emulsifier (Soy Lecithin), Flavour.',
      'NOVA 4 · No flagged additives',
    ],
    ['amber', 'Water, Sugar, Thickeners (412, 415), Salt.', 'NOVA 4 · 2 additives at level 2'],
    ['red', 'Milk, Sugar, Thickener (466), Flavour.', 'NOVA 4 · 1 additive at level 3'],
    ['green', 'Milk, Calcium Carbonate.', 'NOVA 3 · No flagged additives'],
    ['grey', null, 'Ingredients unknown'],
  ] as const)('%s: %s', (state, raw, line) => {
    const m = badgeModel(rec('coles:1', raw), settings);
    expect(m.state).toBe(state);
    expect(m.line).toBe(line);
    expect(m.ariaLabel).toBe(`Foodish, ${state}: ${line}`);
  });

  it('is a hollow ring when the product is not in the snapshot', () => {
    expect(badgeModel(null, settings)).toEqual({
      state: 'missing',
      line: 'Not yet in Foodish',
      ariaLabel: 'Foodish, not rated: Not yet in Foodish',
    });
  });

  it('is grey when the store cannot answer', () => {
    expect(badgeModel('unavailable', settings)).toMatchObject({
      state: 'grey',
      line: 'Foodish data unavailable',
    });
  });

  it('is grey for an image-only list, never green', () => {
    expect(
      badgeModel(rec('coles:1', 'Rolled Oats.', { ingredientsIsImage: true }), settings).state,
    ).toBe('grey');
  });

  it('turns a watch-list hit red', () => {
    const m = badgeModel(
      rec('coles:1', 'Wheat Flour, Raising Agent (500), Salt.'),
      withDefaults({ watchlist: ['500'] }),
    );
    expect(m.state).toBe('red');
    expect(m.line).toMatch(/^NOVA \d · On your watch-list$/);
  });

  it('uses the same label as the product panel colour chip', () => {
    for (const raw of [
      'Water, Sugar, Thickeners (412, 415), Salt.',
      'Milk, Sugar, Thickener (466), Flavour.',
      'Rolled Oats (100%).',
      // Not yet assessed (#70): an INS number with no entry, a mineral salt and an "-ic acid" name.
      'Water, Colour (153).',
      'Milk, Magnesium Sulphate.',
      'Apples, Succinic Acid.',
    ]) {
      const r = rec('coles:1', raw);
      const panel = buildPanelModel({ ingredients: raw }, r, settings);
      expect(badgeModel(r, settings).line).toBe(`NOVA ${panel.nova.group} · ${panel.colour.label}`);
    }
  });
});

describe('badge rendering', () => {
  const settings = withDefaults();
  const models = {
    green: badgeModel(rec('coles:1', 'Rolled Oats (100%).'), settings),
    amber: badgeModel(rec('coles:1', 'Wheat Flour, Emulsifier (Soy Lecithin).'), settings),
    red: badgeModel(rec('coles:1', 'Milk, Thickener (466).'), settings),
    grey: badgeModel(rec('coles:1', null), settings),
    missing: badgeModel(null, settings),
  };

  it.each(Object.entries(models))('%s: a focusable shape with a label and one line', (state, m) => {
    const host = createBadge(document, m, 'corner');
    document.body.append(host);
    expect(host.localName).toBe(BADGE_TAG);
    expect(host.dataset.state).toBe(state);
    const badge = host.shadowRoot?.querySelector<HTMLElement>('.badge');
    expect(badge?.tabIndex).toBe(0);
    expect(badge?.getAttribute('role')).toBe('img');
    expect(badge?.getAttribute('aria-label')).toBe(m.ariaLabel);
    expect(badge?.dataset.state).toBe(state);
    expect(host.shadowRoot?.querySelector('.tip')?.textContent).toBe(m.line);
    expect(host.shadowRoot?.querySelector('style')?.textContent).toContain('.badge');
  });

  it('draws a different shape for every state', () => {
    const shapes = Object.values(models).map((m) => {
      const svg = createBadge(document, m, 'corner').shadowRoot?.querySelector('svg');
      const shape = svg?.firstElementChild;
      return `${shape?.localName}:${shape?.getAttribute('points') ?? shape?.getAttribute('r') ?? ''}`;
    });
    expect(new Set(shapes).size).toBe(shapes.length);
  });

  it('updates in place', () => {
    const host = createBadge(document, models.missing, 'after');
    expect(host.dataset.placement).toBe('inline');
    updateBadge(host, models.red);
    expect(host.dataset.state).toBe('red');
    expect(host.shadowRoot?.querySelector('.tip')?.textContent).toBe(models.red.line);
    expect(host.shadowRoot?.querySelectorAll('svg > *')).toHaveLength(1);
  });

  it('treats page text as text', () => {
    const m = { state: 'grey' as const, line: '<img src=x onerror=alert(1)>', ariaLabel: 'x' };
    const host = createBadge(document, m, 'corner');
    expect(host.shadowRoot?.querySelector('img')).toBeNull();
    expect(host.shadowRoot?.querySelector('.tip')?.textContent).toBe(m.line);
  });

  it('shows the line in the top layer when popovers are supported, so it is not clipped', () => {
    const proto = HTMLElement.prototype as Partial<HTMLElement>;
    const had = 'showPopover' in proto;
    let open = false;
    const show = vi.fn(() => {
      open = true;
    });
    const hide = vi.fn(() => {
      open = false;
    });
    if (!had) {
      Object.assign(proto, { showPopover: show, hidePopover: hide });
    }
    const matches = vi.spyOn(Element.prototype, 'matches').mockImplementation(function (
      this: Element,
      sel: string,
    ) {
      if (sel === ':popover-open') return open;
      return false;
    });
    try {
      // A clipping wrapper, as on the retailer's image box.
      const wrap = document.createElement('div');
      wrap.style.overflow = 'hidden';
      const host = createBadge(document, models.amber, 'corner');
      wrap.append(host);
      document.body.append(wrap);
      const badge = host.shadowRoot?.querySelector<HTMLElement>('.badge');
      const tip = host.shadowRoot?.querySelector<HTMLElement>('.tip');
      if (had) return; // a real implementation: covered by the e2e test
      expect(tip?.getAttribute('popover')).toBe('manual');
      badge?.dispatchEvent(new FocusEvent('focus'));
      expect(show).toHaveBeenCalledTimes(1);
      expect(tip?.style.top).toMatch(/px$/);
      expect(tip?.style.left).toMatch(/px$/);
      badge?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(hide).toHaveBeenCalledTimes(1);
      expect(badge?.classList.contains('dismissed')).toBe(true);
      badge?.dispatchEvent(new MouseEvent('mouseenter'));
      expect(show).toHaveBeenCalledTimes(1); // dismissed until blur or mouseleave
      badge?.dispatchEvent(new FocusEvent('blur'));
      badge?.dispatchEvent(new MouseEvent('mouseenter'));
      expect(show).toHaveBeenCalledTimes(2);
      window.dispatchEvent(new Event('scroll'));
      expect(hide).toHaveBeenCalledTimes(2);
    } finally {
      matches.mockRestore();
      if (!had) {
        delete (proto as { showPopover?: unknown }).showPopover;
        delete (proto as { hidePopover?: unknown }).hidePopover;
      }
    }
  });

  it('without popover support, keeps the line in place with no popover attribute', () => {
    if ('showPopover' in HTMLElement.prototype) return;
    const host = createBadge(document, models.green, 'corner');
    expect(host.shadowRoot?.querySelector('.tip')?.hasAttribute('popover')).toBe(false);
  });

  it('does not follow the tile link when clicked, and Escape hides the line', () => {
    const link = document.createElement('a');
    link.href = '/product/x-1';
    const host = createBadge(document, models.green, 'first');
    link.append(host);
    document.body.append(link);
    const badge = host.shadowRoot?.querySelector<HTMLElement>('.badge');
    const click = new MouseEvent('click', { bubbles: true, composed: true, cancelable: true });
    badge?.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    badge?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(badge?.classList.contains('dismissed')).toBe(true);
    badge?.dispatchEvent(new FocusEvent('blur'));
    expect(badge?.classList.contains('dismissed')).toBe(false);
  });
});

describe.each(['coles', 'woolworths'] as const)('%s list fixture', (retailer) => {
  it('finds every tile and its SKU with the bundled rules', () => {
    loadIntoDocument(join(FIXTURES, LIST[retailer], 'page.html'));
    const [selector] = itemSelectors(retailer, 'list');
    const tiles = [...document.querySelectorAll(selector ?? 'none')];
    expect(tiles.map((t) => readItemFields(t, retailer, 'list', ['sku']).fields.sku)).toEqual(
      expectedSkus(retailer),
    );
  });

  it('badges every tile at the bundled badge anchor and marks it processed', async () => {
    loadIntoDocument(join(FIXTURES, LIST[retailer], 'page.html'));
    const [first, ...rest] = expectedSkus(retailer);
    const db = { [`${retailer}:${first}`]: rec(`${retailer}:${first}`, 'Rolled Oats (100%).') };
    const badges = createListBadges(retailer, deps(retailer, db));
    badges.update(listPage(retailer));
    await badges.flush();

    const tiles = [...document.querySelectorAll(`[${PROCESSED_ATTR}]`)];
    expect(tiles.map((t) => t.getAttribute(PROCESSED_ATTR))).toEqual([first, ...rest]);
    // One batch for the whole page.
    expect(lookups).toEqual([[first, ...rest]]);
    const anchor = ANCHOR[retailer];
    for (const tile of tiles) {
      expect(tile.querySelector(anchor.selector)?.firstElementChild?.localName).toBe(BADGE_TAG);
      // The fixture has no stylesheet, so the anchor is not positioned: the in-flow fallback.
      expect(badgeOf(tile).host?.dataset.placement).toBe('top-right');
      expect(badgeOf(tile).host?.hasAttribute('data-flow')).toBe(true);
      // The anchor holds the product link rather than sitting in it: no nested interactive
      // content, so the badge is its own focusable control and links have no description.
      expect(badgeOf(tile).host?.closest('a, button')).toBeNull();
      expect(badgeOf(tile).badge?.tabIndex).toBe(0);
      expect(badgeOf(tile).badge?.hasAttribute('aria-hidden')).toBe(false);
    }
    expect(document.querySelectorAll('[aria-describedby]')).toHaveLength(0);
    expect(badgeOf(tiles[0] as Element).badge?.dataset.state).toBe('green');
    for (const tile of tiles.slice(1)) expect(badgeOf(tile).badge?.dataset.state).toBe('missing');
    badges.dispose();
    expect(document.querySelectorAll(BADGE_TAG)).toHaveLength(0);
    expect(document.querySelectorAll(`[${PROCESSED_ATTR}]`)).toHaveLength(0);
  });
});

describe('badge anchors from the rules', () => {
  const withAnchor = (badgeAnchor: unknown) => {
    const input = structuredClone(bundled) as ExtractRulesInput;
    const list = input.retailers.coles?.list as Record<string, unknown>;
    list.badgeAnchor = badgeAnchor;
    return ExtractRules.parse(input);
  };

  it('puts the badge at the first anchor that matches inside the tile', async () => {
    loadIntoDocument(join(FIXTURES, LIST.coles, 'page.html'));
    const rules = withAnchor([
      { selector: '.not-there', position: 'first' },
      { selector: '.product__title', position: 'after' },
    ]);
    const badges = createListBadges('coles', deps('coles', {}, { rules }));
    badges.update(listPage('coles'));
    await badges.flush();
    for (const title of document.querySelectorAll('.product__title')) {
      expect(title.nextElementSibling?.localName).toBe(BADGE_TAG);
      expect((title.nextElementSibling as HTMLElement).dataset.placement).toBe('inline');
    }
    badges.dispose();
  });

  it('describes the product link instead of nesting a focusable badge inside it', async () => {
    loadIntoDocument(join(FIXTURES, LIST.coles, 'page.html'));
    // The title sits inside the product link, so this anchor puts the badge in the link.
    const rules = withAnchor([{ selector: '.product__title', position: 'after' }]);
    const [first] = expectedSkus('coles');
    const db = { [`coles:${first}`]: rec(`coles:${first}`, 'Rolled Oats (100%).') };
    const badges = createListBadges('coles', deps('coles', db, { rules }));
    badges.update(listPage('coles'));
    await badges.flush();

    const titles = [...document.querySelectorAll('.product__title')];
    expect(titles.length).toBeGreaterThan(0);
    for (const title of titles) {
      const host = title.nextElementSibling as HTMLElement;
      const link = host.closest('a') as HTMLAnchorElement;
      expect(link).not.toBeNull();
      const badge = host.shadowRoot?.querySelector<HTMLElement>('.badge');
      // Not a second control inside the link, and not part of the link's name.
      expect(badge?.hasAttribute('tabindex')).toBe(false);
      expect(badge?.getAttribute('aria-hidden')).toBe('true');
      // Its words are the link's description, in a hidden node in the same tree as the link.
      const id = link.getAttribute('aria-describedby') ?? '';
      const desc = document.getElementById(id);
      expect(desc?.parentElement).toBe(host);
      expect(desc?.hidden).toBe(true);
      expect(desc?.textContent).toBe(badge?.getAttribute('aria-label'));
    }
    const firstLink = titles[0]?.closest('a') as HTMLAnchorElement;
    expect(
      document.getElementById(firstLink.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toMatch(/^Foodish, green: /);
    // The other links in the tile (the image link) are left alone.
    expect(document.querySelectorAll('a[aria-describedby]')).toHaveLength(titles.length);

    badges.dispose();
    expect(document.querySelectorAll('[aria-describedby]')).toHaveLength(0);
  });

  it.each(['top-right', 'bottom-right'] as const)(
    'pins a %s badge to a positioned anchor, out of the flow',
    async (position) => {
      loadIntoDocument(join(FIXTURES, LIST.coles, 'page.html'));
      for (const el of document.querySelectorAll<HTMLElement>('.product__image_area')) {
        el.style.position = 'relative';
      }
      const rules = withAnchor([{ selector: '.product__image_area', position }]);
      const badges = createListBadges('coles', deps('coles', {}, { rules }));
      badges.update(listPage('coles'));
      await badges.flush();
      const areas = [...document.querySelectorAll('.product__image_area')];
      expect(areas.length).toBeGreaterThan(0);
      for (const area of areas) {
        const host = area.firstElementChild as HTMLElement;
        expect(host.localName).toBe(BADGE_TAG);
        expect(host.dataset.placement).toBe(position);
        expect(host.hasAttribute('data-flow')).toBe(false);
      }
      badges.dispose();
    },
  );

  it('uses the bundled corner anchors for both retailers', () => {
    for (const retailer of ['coles', 'woolworths'] as const) {
      const [first] = bundled.retailers[retailer].list.badgeAnchor;
      expect(first).toMatchObject({ ...ANCHOR[retailer], verified: true });
    }
  });

  it('rejects an anchor list that is not data', () => {
    expect(() => withAnchor([{ selector: 'h2', position: 'replace' }])).toThrow();
    expect(() => withAnchor([])).toThrow();
    expect(() => withAnchor([{ selector: 'h2', position: 'top-left' }])).toThrow();
  });
});

describe('a badge inside a link', () => {
  const settings = withDefaults();
  const amber = badgeModel(rec('coles:1', 'Wheat Flour, Emulsifier (Soy Lecithin).'), settings);
  const red = badgeModel(rec('coles:1', 'Milk, Thickener (466).'), settings);

  function linkedTile() {
    const tile = document.createElement('section');
    const link = document.createElement('a');
    link.href = '/product/x-1';
    link.setAttribute('aria-describedby', 'site-note');
    link.textContent = 'Example product';
    const note = document.createElement('span');
    note.id = 'site-note';
    tile.append(link, note);
    document.body.append(tile);
    return { tile, link };
  }

  const descOf = (link: Element) =>
    (link.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? `missing:${id}`);

  it('keeps the site’s own description, and follows model updates', () => {
    const { link } = linkedTile();
    const host = createBadge(document, amber, 'first');
    placeBadge(host, link, { element: link, position: 'first' });
    expect(descOf(link)).toEqual(['', amber.ariaLabel]);
    updateBadge(host, red);
    expect(descOf(link)).toEqual(['', red.ariaLabel]);
    removeBadge(host);
    expect(link.getAttribute('aria-describedby')).toBe('site-note');
  });

  it('shows the line while the link has focus; Escape hides it', () => {
    const { link } = linkedTile();
    const host = createBadge(document, amber, 'first');
    placeBadge(host, link, { element: link, position: 'first' });
    const badge = host.shadowRoot?.querySelector<HTMLElement>('.badge');
    link.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(badge?.classList.contains('open')).toBe(true);
    link.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(badge?.classList.contains('open')).toBe(false);
    link.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(badge?.classList.contains('open')).toBe(false); // dismissed until focus leaves
    link.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    link.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(badge?.classList.contains('open')).toBe(true);
    // Once removed, the link no longer drives it.
    removeBadge(host);
    badge?.classList.remove('open');
    link.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(badge?.classList.contains('open')).toBe(false);
  });

  it('a corner badge in a tile that is itself a link describes it too', () => {
    const { link } = linkedTile();
    const host = createBadge(document, amber, 'corner');
    placeBadge(host, link, null);
    expect(host.parentElement).toBe(link);
    expect(descOf(link)).toEqual(['', amber.ariaLabel]);
  });

  it('a badge the site removed is replaced without leaving a dangling reference', () => {
    const { link } = linkedTile();
    const old = createBadge(document, amber, 'first');
    placeBadge(old, link, { element: link, position: 'first' });
    old.remove(); // the site's re-render, not ours
    const host = createBadge(document, red, 'first');
    placeBadge(host, link, { element: link, position: 'first' });
    expect(descOf(link)).toEqual(['', red.ariaLabel]);
  });

  it('stays focusable beside a link rather than in it', () => {
    const { link } = linkedTile();
    const host = createBadge(document, amber, 'after');
    placeBadge(host, link, { element: link, position: 'after' });
    expect(host.previousElementSibling).toBe(link);
    expect(host.shadowRoot?.querySelector<HTMLElement>('.badge')?.tabIndex).toBe(0);
    expect(link.getAttribute('aria-describedby')).toBe('site-note');
  });
});

/** A synthetic Coles-shaped results grid. */
function tile(sku: string): HTMLElement {
  const section = document.createElement('section');
  section.dataset.testid = 'product-tile';
  const a = document.createElement('a');
  a.className = 'product__link';
  a.href = `/product/example-product-250g-${sku}`;
  const h2 = document.createElement('h2');
  h2.className = 'product__title';
  h2.textContent = `Example ${sku}`;
  a.append(h2);
  section.append(a);
  return section;
}

function grid(skus: string[]): HTMLElement {
  const results = document.createElement('div');
  results.id = 'results';
  results.append(...skus.map(tile));
  document.body.append(results);
  return results;
}

describe('incremental processing', () => {
  const db = Object.fromEntries(
    ['1000001', '1000002', '1000003', '1000004'].map((s) => [
      `coles:${s}`,
      rec(`coles:${s}`, 'Wheat Flour, Emulsifier (Soy Lecithin).'),
    ]),
  );

  it('processes only tiles added by infinite scroll', async () => {
    const results = grid(['1000001', '1000002']);
    const badges = createListBadges('coles', deps('coles', db));
    badges.update(listPage('coles'));
    await badges.flush();
    const firstHost = results.querySelector(BADGE_TAG);
    expect(lookups).toEqual([['1000001', '1000002']]);

    const read = vi.spyOn(Element.prototype, 'querySelector');
    results.append(tile('1000003'), tile('1000004'));
    await tick();
    await badges.flush();
    expect(lookups).toEqual([
      ['1000001', '1000002'],
      ['1000003', '1000004'],
    ]);
    // The old tiles were not read again: every querySelector ran inside a new tile.
    const scopes = read.mock.contexts as Element[];
    expect(scopes.length).toBeGreaterThan(0);
    for (const el of scopes) expect(el.getAttribute(PROCESSED_ATTR)).toMatch(/^100000[34]$/);
    read.mockRestore();

    expect(results.querySelectorAll(BADGE_TAG)).toHaveLength(4);
    expect(results.querySelector(BADGE_TAG)).toBe(firstHost);
    badges.dispose();
  });

  it('observes the results container, not the whole page', async () => {
    grid(['1000001', '1000002']);
    const badges = createListBadges('coles', deps('coles', db));
    badges.update(listPage('coles'));
    await badges.flush();
    // A tile outside the results container (e.g. a "recently viewed" strip) is ignored.
    document.body.append(tile('1000003'));
    await tick();
    await badges.flush();
    expect(lookups).toEqual([['1000001', '1000002']]);
    badges.dispose();
  });

  it('waits for client-rendered tiles, then narrows to their container', async () => {
    const badges = createListBadges('coles', deps('coles', db));
    badges.update(listPage('coles'));
    await badges.flush();
    expect(lookups).toEqual([]);
    const results = grid(['1000001']);
    await tick();
    await badges.flush();
    expect(lookups).toEqual([['1000001']]);
    results.append(tile('1000002'));
    document.body.append(tile('1000003'));
    await tick();
    await badges.flush();
    expect(lookups).toEqual([['1000001'], ['1000002']]);
    badges.dispose();
  });

  it('reprocesses a recycled tile and restores a badge the site removed', async () => {
    const results = grid(['1000001', '1000002']);
    const badges = createListBadges(
      'coles',
      deps('coles', { ...db, 'coles:1000002': undefined as never }),
    );
    badges.update(listPage('coles'));
    await badges.flush();
    const [first, second] = [...results.children] as HTMLElement[];
    expect(badgeOf(second as Element).badge?.dataset.state).toBe('missing');

    // A virtualised list reuses the element for another product.
    second?.querySelector('a')?.setAttribute('href', '/product/example-1000003');
    await tick();
    await badges.flush();
    expect(second?.getAttribute(PROCESSED_ATTR)).toBe('1000003');
    expect(badgeOf(second as Element).badge?.dataset.state).toBe('amber');
    expect(second?.querySelectorAll(BADGE_TAG)).toHaveLength(1);

    // A re-render drops our badge: it comes back, once.
    first?.querySelector(BADGE_TAG)?.remove();
    await tick();
    await badges.flush();
    expect(first?.querySelectorAll(BADGE_TAG)).toHaveLength(1);
    expect(lookups).toEqual([['1000001', '1000002'], ['1000003']]);
    badges.dispose();
  });

  it('picks up a tile whose link renders after the tile', async () => {
    const results = grid(['1000001']);
    const badges = createListBadges('coles', deps('coles', db));
    badges.update(listPage('coles'));
    await badges.flush();
    const shell = document.createElement('section');
    shell.dataset.testid = 'product-tile';
    results.append(shell);
    await tick();
    await badges.flush();
    expect(shell.hasAttribute(PROCESSED_ATTR)).toBe(false);
    shell.append(tile('1000002').firstElementChild as Element);
    await tick();
    await badges.flush();
    expect(shell.getAttribute(PROCESSED_ATTR)).toBe('1000002');
    badges.dispose();
  });

  describe('with a resultsContainer rule', () => {
    const withContainer = (selector: string) => {
      const input = structuredClone(bundled) as ExtractRulesInput;
      const list = input.retailers.coles?.list as Record<string, unknown>;
      list.resultsContainer = [{ selector: '.not-there' }, { selector }];
      return ExtractRules.parse(input);
    };
    const strip = (skus: string[]) => {
      const el = document.createElement('div');
      el.className = 'carousel';
      el.append(...skus.map(tile));
      document.body.append(el);
      return el;
    };

    it('observes the main grid, not a strip that rendered first', async () => {
      const carousel = strip(['1000001']);
      const results = grid(['1000002']);
      const rules = withContainer('#results');
      const badges = createListBadges('coles', deps('coles', db, { rules }));
      badges.update(listPage('coles'));
      await badges.flush();
      // The first scan badges every tile on the page.
      expect(lookups).toEqual([['1000001', '1000002']]);
      results.append(tile('1000003'));
      carousel.append(tile('1000004'));
      await tick();
      await badges.flush();
      expect(lookups).toEqual([['1000001', '1000002'], ['1000003']]);
      badges.dispose();
    });

    it('switches to the grid when it fills in after a strip narrowed the observer', async () => {
      vi.useFakeTimers();
      try {
        const rules = withContainer('#results');
        const badges = createListBadges(
          'coles',
          deps('coles', db, { rules, containerCheckMs: 50 }),
        );
        badges.update(listPage('coles'));
        await badges.flush();
        // Client-side rendering: a carousel's tiles arrive first, then the (empty) grid.
        strip(['1000001']);
        const results = grid([]);
        await vi.advanceTimersByTimeAsync(0);
        await badges.flush();
        expect(lookups).toEqual([['1000001']]);
        // The observer narrowed to the carousel, so these arrive unseen...
        results.append(tile('1000002'));
        await vi.advanceTimersByTimeAsync(0);
        await badges.flush();
        expect(lookups).toEqual([['1000001']]);
        // ...until the container check sees the grid holds a tile and rescans.
        await vi.advanceTimersByTimeAsync(60);
        await badges.flush();
        expect(lookups).toEqual([['1000001'], ['1000002']]);
        results.append(tile('1000003'));
        await vi.advanceTimersByTimeAsync(0);
        await badges.flush();
        expect(lookups).toEqual([['1000001'], ['1000002'], ['1000003']]);
        badges.dispose();
      } finally {
        vi.useRealTimers();
      }
    });

    it("falls back to the tiles' container when the rule matches nothing with tiles", async () => {
      const empty = document.createElement('div');
      empty.className = 'empty';
      document.body.append(empty);
      const results = grid(['1000001']);
      const rules = withContainer('.empty');
      const badges = createListBadges('coles', deps('coles', db, { rules }));
      badges.update(listPage('coles'));
      await badges.flush();
      results.append(tile('1000002'));
      empty.append(tile('1000003'));
      await tick();
      await badges.flush();
      // Scoped to #results (the current behaviour); .empty only gained a tile later.
      expect(lookups).toEqual([['1000001'], ['1000002']]);
      badges.dispose();
    });
  });

  it('keeps badges across list-to-list navigation and removes them on other pages', async () => {
    const results = grid(['1000001']);
    const badges = createListBadges('coles', deps('coles', db));
    badges.update(listPage('coles'));
    await badges.flush();
    const host = results.querySelector(BADGE_TAG);
    badges.update(listPage('coles'));
    await badges.flush();
    expect(results.querySelector(BADGE_TAG)).toBe(host);
    expect(lookups).toHaveLength(1);
    badges.update({ page: { retailer: 'coles', pageType: 'product', sku: '1' } });
    expect(results.querySelector(BADGE_TAG)).toBeNull();
    badges.dispose();
  });

  it('shows grey when the store is unavailable', async () => {
    const results = grid(['1000001']);
    const badges = createListBadges('coles', {
      ...deps('coles', db),
      lookupMany: async () => {
        throw new Error('no background');
      },
    });
    badges.update(listPage('coles'));
    await badges.flush();
    const { badge } = badgeOf(results.firstElementChild as Element);
    expect(badge?.dataset.state).toBe('grey');
    expect(badge?.getAttribute('aria-label')).toBe('Foodish, grey: Foodish data unavailable');
    badges.dispose();
  });

  it('re-colours from the stored settings when they change (watch-list → red)', async () => {
    const results = grid(['1000001']);
    let settings = withDefaults();
    let changed: () => void = () => {};
    const badges = createListBadges(
      'coles',
      deps('coles', db, {
        getSettings: async () => settings,
        watchSettings: (cb) => {
          changed = cb;
          return () => {};
        },
      }),
    );
    badges.update(listPage('coles'));
    await badges.flush();
    expect(badgeOf(results.firstElementChild as Element).badge?.dataset.state).toBe('amber');
    settings = withDefaults({ watchlist: ['322'] });
    changed();
    await vi.waitFor(() =>
      expect(badgeOf(results.firstElementChild as Element).badge?.dataset.state).toBe('red'),
    );
    expect(lookups).toHaveLength(1);
    badges.dispose();
  });
});
