// @vitest-environment happy-dom
/**
 * Cart summary: the drawer lifecycle on the real Coles trolley fixture, the rendered copy, and
 * that no network call is made with cart data (AGENTS.md non-negotiable 1).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import bundled from '../../data/extract-rules.json';
import type { SnapshotRecord } from '../../src/contract';
import type { PageSnapshot } from '../../src/extract';
import { ExtractRules, type ExtractRulesInput } from '../../src/extract/rules-schema';
import { withDefaults } from '../../src/score';
import { scoreRecord } from '../../src/ui/badges/model';
import {
  buildCartSummary,
  CART_SUMMARY_TAG,
  CartSummary,
  type CartSummaryDeps,
  createCartSummary,
} from '../../src/ui/cart';
import { record } from '../store/fixtures';

const FIXTURE = join(__dirname, '../fixtures/coles/cart/trolley-drawer/page.html');
const HOME: PageSnapshot = { page: { retailer: 'coles', pageType: 'other' } };
const CHECKOUT: PageSnapshot = { page: { retailer: 'coles', pageType: 'cart' } };

const NOVA4 =
  'Water, Beef Flavour, Sugar, Maltodextrin, Thickener (1422), Flavour Enhancer (621), Colour (150d).';

/** Spinach (NOVA 1, 100 kJ/100 g) and the recipe base (NOVA 4, 400 kJ/100 g). Sugar is missing. */
const RECORDS: Record<string, SnapshotRecord> = {
  '1499340': rec('1499340', 'Spinach.', 100, ['Fruit & Vegetables', 'Vegetables', 'Salad']),
  '8078500': rec('8078500', NOVA4, 400),
};

function rec(sku: string, ingredientsRaw: string, energyKj: number, categoryPath?: string[]) {
  const base = record(Number(sku));
  return record(Number(sku), {
    key: `coles:${sku}`,
    ingredientsRaw,
    categoryPath: categoryPath ?? base.categoryPath,
    nutrition: { ...base.nutrition, per100: { ...base.nutrition.per100, energyKj } },
  });
}

function drawerNodes(): Node[] {
  const parsed = new DOMParser().parseFromString(readFileSync(FIXTURE, 'utf8'), 'text/html');
  return [...parsed.body.childNodes].map((n) => document.importNode(n, true));
}

function lookupMany(_r: string, skus: string[]) {
  return Promise.resolve(skus.map((s) => RECORDS[s] ?? null));
}

function setup(overrides: Partial<CartSummaryDeps> = {}) {
  const deps: Partial<CartSummaryDeps> = {
    doc: document,
    lookupMany: vi.fn(lookupMany),
    getSettings: () => Promise.resolve(withDefaults({ watchlist: [] })),
    watchSettings: () => () => {},
    debounceMs: 5,
    ...overrides,
  };
  const cart = createCartSummary('coles', deps);
  return { cart, deps };
}

const summaryHost = () => document.querySelector<HTMLElement>(CART_SUMMARY_TAG);
const summaryText = () => summaryHost()?.shadowRoot?.textContent ?? '';

let dispose: (() => void) | null = null;
beforeEach(() => {
  document.body.replaceChildren();
});
afterEach(() => {
  dispose?.();
  dispose = null;
  vi.restoreAllMocks();
});

describe('fixture records', () => {
  it('score as the tests assume', () => {
    expect(scoreRecord(RECORDS['1499340'] as SnapshotRecord).nova.group).toBe(1);
    expect(scoreRecord(RECORDS['8078500'] as SnapshotRecord).nova.group).toBe(4);
  });
});

describe('createCartSummary (Coles trolley drawer)', () => {
  it('appears when the drawer opens and goes when it closes', async () => {
    const { cart } = setup();
    dispose = cart.dispose;
    cart.update(HOME);
    await cart.flush();
    expect(summaryHost()).toBeNull();

    // Open: the drawer is mounted into <body>; the body observer notices on its own.
    document.body.append(...drawerNodes());
    await vi.waitFor(() => expect(summaryHost()).not.toBeNull());
    const host = summaryHost() as HTMLElement;
    // Docked at the top of the drawer body (cartSummaryAnchor, position first).
    expect(host.parentElement?.getAttribute('data-testid')).toBe('drawer-body-trolley-drawer');
    expect(host.parentElement?.firstElementChild).toBe(host);
    // 120 g × 100 kJ = 120 kJ (NOVA 1); 175 g × 400 kJ = 700 kJ (NOVA 4); kiwifruit and sugar
    // are not in the snapshot.
    expect(summaryText()).toContain(
      '85% of this shop’s energy comes from ultra-processed food (NOVA 4).',
    );
    expect(summaryText()).toContain('Based on 2 of 4 items with known data.');
    expect(summaryText()).toContain('Coles Simply Australian Raw Sugar | 1Kg');
    expect(summaryText()).toContain('not yet in Foodish');
    expect(summaryText()).toContain('1 line without a quantity');

    // Close: MUI unmounts the drawer.
    document.querySelector('[role="dialog"][aria-modal="true"]')?.remove();
    await vi.waitFor(() => expect(summaryHost()).toBeNull());
  });

  it('updates when a quantity changes (a property change, no mutation)', async () => {
    document.body.append(...drawerNodes());
    const { cart } = setup();
    dispose = cart.dispose;
    cart.update(HOME);
    await cart.flush();
    expect(summaryText()).toContain('85% of this shop’s energy');

    const select = document.querySelector<HTMLSelectElement>(
      'select[name="1499340-quantity-utils"]',
    );
    if (!select) throw new Error('fixture changed');
    select.value = '2';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    // 700 ÷ (240 + 700) = 74%.
    await vi.waitFor(() => expect(summaryText()).toContain('74% of this shop’s energy'));
    expect(document.querySelectorAll(CART_SUMMARY_TAG)).toHaveLength(1);
  });

  it('looks each SKU up once, in one batch', async () => {
    document.body.append(...drawerNodes());
    const { cart, deps } = setup();
    dispose = cart.dispose;
    cart.update(HOME);
    await cart.flush();
    await cart.flush();
    expect(deps.lookupMany).toHaveBeenCalledTimes(1);
    expect(deps.lookupMany).toHaveBeenCalledWith('coles', [
      '3974092',
      '1499340',
      '6979376',
      '8078500',
      '294182',
    ]);
  });

  it('shows every line as unknown when the local store cannot answer', async () => {
    document.body.append(...drawerNodes());
    const { cart } = setup({ lookupMany: () => Promise.reject(new Error('no store')) });
    dispose = cart.dispose;
    cart.update(HOME);
    await cart.flush();
    expect(summaryText()).toContain('Not enough data for this shop yet');
    expect(summaryText().match(/Foodish data unavailable/g)).toHaveLength(4);
  });

  it('reads lines on a checkout page with no drawer, as a floating card', async () => {
    const { cart } = setup();
    dispose = cart.dispose;
    // The lines without the drawer section around them.
    const drawer = drawerNodes();
    document.body.append(...drawer);
    const section = document.querySelector('section[data-testid="trolley-drawer"]');
    const content = document.querySelector('[data-testid="trolley-drawer-content"]');
    if (!section || !content) throw new Error('fixture changed');
    document.body.replaceChildren(content);

    cart.update(HOME);
    await cart.flush();
    expect(summaryHost()).toBeNull(); // not a cart route, no drawer: nothing

    cart.update(CHECKOUT);
    await cart.flush();
    expect(summaryHost()?.parentElement).toBe(document.body);
    expect(summaryHost()?.shadowRoot?.querySelector('.cart.floating')).not.toBeNull();
    expect(summaryText()).toContain('85% of this shop’s energy');
  });

  it('removes the summary on dispose and on another retailer', async () => {
    document.body.append(...drawerNodes());
    const { cart } = setup();
    cart.update(HOME);
    await cart.flush();
    expect(summaryHost()).not.toBeNull();
    cart.update({ page: null });
    expect(summaryHost()).toBeNull();
    cart.update(HOME);
    await cart.flush();
    expect(summaryHost()).not.toBeNull();
    cart.dispose();
    expect(summaryHost()).toBeNull();
  });

  it('makes no network request with cart data', async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('network')));
    vi.stubGlobal('fetch', fetchSpy);
    const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, 'open');
    const xhrSend = vi.spyOn(XMLHttpRequest.prototype, 'send');
    const storageSpies = [
      vi.spyOn(Storage.prototype, 'setItem'),
      vi.spyOn(fakeBrowser.storage.local, 'set'),
      vi.spyOn(fakeBrowser.storage.session, 'set'),
      vi.spyOn(fakeBrowser.storage.sync, 'set'),
      ...(globalThis.indexedDB ? [vi.spyOn(globalThis.indexedDB, 'open')] : []),
    ];
    const beacon = vi.fn(() => true);
    Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true });
    try {
      // The real settings path (wxt storage over fakeBrowser), so a write there would show.
      const cart = createCartSummary('coles', {
        doc: document,
        lookupMany: vi.fn(lookupMany),
        debounceMs: 5,
      });
      dispose = cart.dispose;
      cart.update(HOME);
      document.body.append(...drawerNodes());
      await vi.waitFor(() => expect(summaryHost()).not.toBeNull());
      const select = document.querySelector<HTMLSelectElement>('select');
      expect(select).not.toBeNull();
      if (select) {
        select.value = '2';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      await cart.flush();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(xhrOpen).not.toHaveBeenCalled();
      expect(xhrSend).not.toHaveBeenCalled();
      expect(beacon).not.toHaveBeenCalled();
      // Nor is the cart persisted anywhere.
      for (const spy of storageSpies) expect(spy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      delete (navigator as { sendBeacon?: unknown }).sendBeacon;
    }
  });
});

describe('CartSummary', () => {
  const items = [
    {
      fields: {
        sku: '8078500',
        name: 'Recipe base | 175g',
        quantity: 2,
        price: 4,
        packSize: { value: 175, unit: 'g' as const },
      },
    },
    {
      fields: {
        sku: '1499340',
        name: 'Spinach | 120g',
        quantity: 1,
        price: 3.3,
        packSize: { value: 120, unit: 'g' as const },
      },
    },
    {
      fields: {
        sku: '294182',
        name: 'Sugar | 1Kg',
        quantity: 1,
        price: 1.8,
        packSize: { value: 1, unit: 'kg' as const },
      },
    },
  ];
  const lookups = new Map(Object.entries(RECORDS));

  function shown(model: ReturnType<typeof buildCartSummary>): HTMLElement {
    const el = document.createElement('div');
    document.body.append(el);
    render(<CartSummary model={model} />, el);
    return el;
  }

  it('hides spend figures while the price kind is unconfirmed', () => {
    const el = shown(buildCartSummary(items, lookups, withDefaults({ watchlist: [] }), null));
    expect(el.textContent).not.toMatch(/of spend/);
    expect(el.textContent).toContain('Spend figures are not shown');
  });

  it('shows spend shares with line totals', () => {
    const el = shown(buildCartSummary(items, lookups, withDefaults({ watchlist: [] }), 'line'));
    // Known spend 4 + 3.30; NOVA 4 is 4 → 55%. Unknown: 1.80 of 9.10 → 20%.
    expect(el.textContent).toContain(
      '55% of spend on items with known data is on NOVA 4 products.',
    );
    expect(el.textContent).toContain('20% of spend ($1.80).');
  });

  it('lists drivers and watch-list hits', () => {
    const el = shown(buildCartSummary(items, lookups, withDefaults({ watchlist: ['621'] }), null));
    expect(el.querySelector('.drivers')?.textContent).toContain('Recipe base | 175g');
    expect(el.textContent).toMatch(/1 item contains additives on your watch-list: .*621/);
  });

  it('is labelled, and its details toggle is a button with aria-expanded', () => {
    const el = shown(buildCartSummary(items, lookups, withDefaults({ watchlist: [] }), null));
    expect(el.querySelector('section')?.getAttribute('aria-label')).toBe('Foodish trolley summary');
    const toggle = el.querySelector('button.toggle') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('#foodish-cart-body')?.hasAttribute('hidden')).toBe(true);
  });

  it('shows no percentage when fewer than half the lines have known data', () => {
    // Only the recipe base is known (1 of 3 lines), and it is NOVA 4: no "100%" headline.
    const sparse = new Map(Object.entries(RECORDS).filter(([sku]) => sku === '8078500'));
    const el = shown(buildCartSummary(items, sparse, withDefaults({ watchlist: [] }), null));
    expect(el.querySelector('.headline')?.textContent).toBe(
      'Not enough data for this shop yet to say how much of its energy comes from ultra-processed food.',
    );
    expect(el.textContent).toContain('1 of 3 items has known data.');
    expect(el.textContent).not.toMatch(/\d+% of this shop/);
    expect(el.querySelector('section')?.getAttribute('data-share')).toBe('unknown');
  });

  it('hides the spend and driver shares too when fewer than half the lines are known (#21)', () => {
    const sparse = new Map(Object.entries(RECORDS).filter(([sku]) => sku === '8078500'));
    const model = buildCartSummary(items, sparse, withDefaults({ watchlist: [] }), 'line');
    // The figures exist in the metrics; the summary just doesn't show them.
    expect(model.metrics.drivers.length).toBeGreaterThan(0);
    expect(model.metrics.spend?.upfShare).not.toBeNull();
    const el = shown(model);
    expect(el.querySelector('.drivers')).toBeNull();
    expect(el.textContent).not.toContain('Largest NOVA 4 energy contributions');
    expect(el.textContent).not.toMatch(/of spend on items with known data/);
    expect(el.textContent).toContain(
      'Spend share and largest NOVA 4 contributions are shown once at least half the items have known data.',
    );
  });

  it('shows no placeholder line when enough lines are known', () => {
    const el = shown(buildCartSummary(items, lookups, withDefaults({ watchlist: [] }), 'line'));
    expect(el.textContent).not.toContain('are shown once at least half');
  });

  it('renders page text as text, never markup', () => {
    const evil = [
      { fields: { sku: '1', name: '<img src=x onerror=alert(1)> | 100g', quantity: 1 } },
    ];
    const el = shown(buildCartSummary(evil, new Map(), withDefaults({ watchlist: [] }), null));
    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).toContain('<img src=x onerror=alert(1)>');
  });
});

describe('bundled rules', () => {
  it('parse with the cart keys', () => {
    expect(ExtractRules.safeParse(bundled as ExtractRulesInput).success).toBe(true);
  });
});
