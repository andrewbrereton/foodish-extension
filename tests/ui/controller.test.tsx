// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ComponentChild, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { ExtractedProduct, type SnapshotRecord } from '../../src/contract';
import type { PageSnapshot, PanelPlacement } from '../../src/extract';
import { withDefaults } from '../../src/score';
import { createProductPanel } from '../../src/ui/panel';
import { loadSettings, type PanelDeps, SETTINGS_STORAGE_KEY } from '../../src/ui/panel/controller';

const fixture = (name: string): Document =>
  new DOMParser().parseFromString(
    readFileSync(join(__dirname, '../fixtures/synthetic', name), 'utf8'),
    'text/html',
  ) as unknown as Document;

const PRODUCT: PageSnapshot = {
  page: { retailer: 'coles', pageType: 'product', sku: '1234567' },
  identity: { sku: '1234567', gtin: '9300000000002' },
};

let container: HTMLElement;
let placements: (PanelPlacement | null)[];
let removed: number;

beforeEach(() => {
  fakeBrowser.reset();
  container = document.createElement('div');
  document.body.append(container);
  placements = [];
  removed = 0;
});

afterEach(() => {
  render(null, container);
  container.remove();
});

function deps(over: Partial<PanelDeps> = {}): Partial<PanelDeps> {
  return {
    doc: fixture('product-embedded.html'),
    lookup: async () => ({ status: 'unconfirmed', confirmedAt: null }) as SnapshotRecord,
    getSettings: async () => withDefaults(),
    report: vi.fn(),
    contribute: vi.fn(),
    mount: async (placement, renderPanel: () => ComponentChild) => {
      placements.push(placement);
      act(() => render(renderPanel(), container));
      return {
        remove: () => {
          removed++;
          render(null, container);
        },
      };
    },
    ...over,
  };
}

const ctx = {} as ContentScriptContext;

describe('createProductPanel', () => {
  it('extracts, looks up and renders the panel on a product page', async () => {
    const lookup = vi.fn(deps().lookup as PanelDeps['lookup']);
    const d = deps({ lookup });
    const panel = createProductPanel(ctx, 'coles', d);
    await act(() => panel.update(PRODUCT));
    expect(lookup).toHaveBeenCalledWith('coles', '1234567', '9300000000002');
    expect(container.querySelector('.status')?.textContent).toBe('Unconfirmed');
    expect(container.querySelector('.nova')?.textContent).toBe('Ultra-processed (NOVA 4)');
    expect(container.querySelector('table')).not.toBeNull();
    // Extraction markers for the live canary (foodish-web), identity included.
    const section = container.querySelector<HTMLElement>('section.panel');
    expect(section?.dataset.foodishSku).toBe('1234567');
    expect(section?.dataset.foodishGtin).toBe('9300000000002');
    expect(section?.dataset.foodishName).toBe('found');
    expect(d.report).not.toHaveBeenCalled();
    // A complete extraction is handed to the background for compare-and-contribute.
    expect(d.contribute).toHaveBeenCalledTimes(1);
    const [product, rulesVersion] = (d.contribute as ReturnType<typeof vi.fn>).mock.calls[0] ?? [];
    expect(ExtractedProduct.parse(product)).toMatchObject({
      retailer: 'coles',
      retailerSku: '1234567',
    });
    expect(rulesVersion).toEqual(expect.any(String));
    // The bundled rules anchor the panel after the product heading in this fixture.
    expect(placements[0]?.element.tagName).toBe('H1');
  });

  it('reports failed fields and shows them as unknown', async () => {
    const doc = new DOMParser().parseFromString(
      '<html><body><p>nothing</p></body></html>',
      'text/html',
    ) as unknown as Document;
    const d = deps({ doc, lookup: async () => null });
    const panel = createProductPanel(ctx, 'coles', d);
    await act(() => panel.update({ page: { retailer: 'coles', pageType: 'product' } }));
    const fields = (d.report as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0].field);
    expect(fields).toEqual(
      expect.arrayContaining(['ingredients', 'nutrition', 'name', 'identity']),
    );
    expect(fields).not.toContain('hsr');
    expect(d.contribute).not.toHaveBeenCalled();
    expect(container.querySelector('.chip')?.getAttribute('data-colour')).toBe('grey');
    expect(container.querySelector('.status')?.textContent).toBe('Not yet in Foodish');
    expect(container.querySelector<HTMLElement>('section.panel')?.dataset).toMatchObject({
      foodishName: 'missing',
      foodishIngredients: 'missing',
      foodishNutrition: 'missing',
      foodishNutritionPer100: '0',
    });
    expect(container.querySelector('[data-foodish-sku]')).toBeNull();
    // No anchor matched: the floating tab.
    expect(placements).toEqual([null]);
    expect(container.querySelector('.panel.floating')).not.toBeNull();
  });

  it('removes the panel on leaving a product page and on dispose', async () => {
    const panel = createProductPanel(ctx, 'coles', deps());
    await act(() => panel.update(PRODUCT));
    await act(() => panel.update({ page: { retailer: 'coles', pageType: 'list' } }));
    expect(removed).toBe(1);
    expect(container.querySelector('.panel')).toBeNull();
    await act(() => panel.update(PRODUCT));
    panel.dispose();
    expect(removed).toBe(2);
  });

  it('keeps exactly one panel when navigating back and forth', async () => {
    const panel = createProductPanel(ctx, 'coles', deps());
    const LIST: PageSnapshot = { page: { retailer: 'coles', pageType: 'list' } };
    for (const snap of [PRODUCT, LIST, PRODUCT, PRODUCT, LIST, PRODUCT]) {
      await act(() => panel.update(snap));
    }
    // Overlapping updates (a fast back-and-forth before the first one mounts).
    await act(() =>
      Promise.all([panel.update(PRODUCT), panel.update(LIST), panel.update(PRODUCT)]).then(
        () => {},
      ),
    );
    expect(placements.length - removed).toBe(1);
    expect(container.querySelectorAll('.panel')).toHaveLength(1);
    panel.dispose();
    expect(placements.length - removed).toBe(0);
  });

  it('drops a stale render when the page changes during the lookup', async () => {
    let resolve: (r: SnapshotRecord | null) => void = () => {};
    const d = deps({ lookup: () => new Promise((r) => (resolve = r)) });
    const panel = createProductPanel(ctx, 'coles', d);
    const pending = panel.update(PRODUCT);
    panel.dispose();
    resolve(null);
    await pending;
    expect(placements).toEqual([]);
  });

  it('shows an unavailable status when the store cannot answer', async () => {
    const panel = createProductPanel(ctx, 'coles', deps({ lookup: async () => 'unavailable' }));
    await act(() => panel.update(PRODUCT));
    expect(container.querySelector('.status')?.textContent).toBe('Foodish data unavailable');
  });
});

describe('loadSettings', () => {
  it('uses the defaults when nothing is stored or the value is invalid', async () => {
    expect(await loadSettings()).toEqual(withDefaults());
    await fakeBrowser.storage.local.set({ 'foodish:score:settings': { watchlist: 'x' } });
    expect(await loadSettings()).toEqual(withDefaults());
  });

  it('reads stored settings', async () => {
    const stored = withDefaults({ watchlist: ['102'] });
    await fakeBrowser.storage.local.set({
      [SETTINGS_STORAGE_KEY.replace(/^local:/, '')]: stored,
    });
    expect(await loadSettings()).toEqual(stored);
  });
});
