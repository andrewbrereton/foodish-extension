/**
 * The popup, rendered with Preact into a linkedom document. Settings go through the real
 * storage-backed get/set (fakeBrowser), so these tests check what persists. Sync, download,
 * open-in-tab and the contributor-ID reset are stubbed.
 */
import { parseHTML } from 'linkedom';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { getContributeEnabled } from '../../src/contribute/settings';
import { LINKS, Popup, type PopupDeps, searchAdditives } from '../../src/popup/Popup';
import { withDefaults } from '../../src/score';
import { presets } from '../../src/score/presets';
import { exportWatchlist } from '../../src/score/watchlist-file';
import type { SyncStatus } from '../../src/store';
import { loadSettings, saveSettings } from '../../src/store/settings';
import { getSendErrorCounts } from '../../src/telemetry/consent';

let container: HTMLElement;
let win: Window & typeof globalThis;

/** linkedom lacks some form-control properties; give them browser-like behaviour. */
function shimControls(w: Window & typeof globalThis) {
  const input = w.HTMLInputElement.prototype;
  if (!Object.hasOwn(input, 'checked')) {
    const state = new WeakMap<object, boolean>();
    Object.defineProperty(input, 'checked', {
      configurable: true,
      get(this: Element) {
        return state.get(this) ?? this.hasAttribute('checked');
      },
      set(this: Element, value: unknown) {
        state.set(this, Boolean(value));
      },
    });
  }
  // linkedom's select.value is read-only.
  const select = w.HTMLSelectElement.prototype;
  {
    const state = new WeakMap<object, string>();
    Object.defineProperty(select, 'value', {
      configurable: true,
      get(this: Element) {
        return (
          state.get(this) ?? this.querySelector('option[selected]')?.getAttribute('value') ?? ''
        );
      },
      set(this: Element, value: unknown) {
        state.set(this, String(value));
      },
    });
  }
}

beforeEach(() => {
  fakeBrowser.reset();
  const { window, document } = parseHTML(
    '<!doctype html><html><body><div id="app"></div></body></html>',
  );
  win = window as unknown as Window & typeof globalThis;
  shimControls(win);
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', document);
  container = document.getElementById('app') as unknown as HTMLElement;
});

afterEach(() => {
  render(null, container);
  vi.unstubAllGlobals();
});

const STATUS: SyncStatus = {
  snapshotVersion: 3,
  lastSyncAt: '2026-11-30T21:00:00.000Z',
  records: 1234,
  rulesVersion: null,
  lastError: null,
};

function stubs(overrides: Partial<PopupDeps> = {}) {
  return {
    resetContributorId: vi.fn(async () => {}),
    getSyncStatus: vi.fn(async () => STATUS),
    syncNow: vi.fn(async () => ({
      outcome: 'synced' as const,
      status: { ...STATUS, lastSyncAt: '2026-12-01T01:00:00.000Z', records: 1300 },
    })),
    openInTab: vi.fn(),
    download: vi.fn(),
    ...overrides,
  };
}

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

async function mount(browserName = 'chrome', deps = stubs(), inTab = false) {
  await act(async () => {
    render(h(Popup, { browser: browserName, deps, inTab }), container);
  });
  await settle();
  await settle();
  return deps;
}

const $ = <T extends Element = HTMLElement>(selector: string) =>
  container.querySelector(selector) as T | null;

function button(name: string): HTMLButtonElement {
  const b = [...container.querySelectorAll('button')].find(
    (el) => (el.getAttribute('aria-label') ?? el.textContent?.trim()) === name,
  );
  if (!b) throw new Error(`no button "${name}"`);
  return b as HTMLButtonElement;
}

async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new win.Event('click', { bubbles: true }));
  });
  await settle();
}

async function fire(el: Element, type: 'change' | 'input') {
  await act(async () => {
    el.dispatchEvent(new win.Event(type, { bubbles: true }));
  });
  await settle();
}

async function type(selector: string, value: string) {
  const input = $<HTMLInputElement>(selector) as HTMLInputElement;
  input.value = value;
  await fire(input, 'input');
}

function statuses() {
  return [...container.querySelectorAll('[role="status"], [role="alert"]')]
    .map((el) => el.textContent)
    .join(' | ');
}

describe('searchAdditives', () => {
  it('finds by number prefix, E-number and name fragment', () => {
    expect(searchAdditives('47').map((e) => e.ins)).toEqual(['471', '472e', '476']);
    expect(searchAdditives('E471').map((e) => e.ins)).toEqual(['471']);
    expect(searchAdditives('lecith').map((e) => e.ins)).toEqual(['322']);
    expect(searchAdditives('  ')).toEqual([]);
  });
});

describe('watch-list', () => {
  it('adds an additive found by name and saves it', async () => {
    await mount();
    await type('#watch-search', 'xanthan');
    await click(button('Add Xanthan gum (415)'));
    expect((await loadSettings()).watchlist).toEqual(['415']);
    expect($('ul[aria-label="Your watch-list"]')?.textContent).toContain('Xanthan gum (415)');
    expect(statuses()).toContain('Added Xanthan gum (415).');
  });

  it('adds an INS number with no evidence entry', async () => {
    await mount();
    await type('#watch-search', 'E153');
    await click(button('Add INS 153'));
    expect((await loadSettings()).watchlist).toEqual(['153']);
  });

  it('removes an additive', async () => {
    await saveSettings(withDefaults({ watchlist: ['153', '415'] }));
    await mount();
    await click(button('Remove INS 153'));
    expect((await loadSettings()).watchlist).toEqual(['415']);
  });

  it('shows the watch-list count and marks the list as its own scroll box (#61)', async () => {
    await saveSettings(withDefaults({ watchlist: ['153', '415'] }));
    await mount();
    const list = $('ul[aria-label="Your watch-list"]');
    expect(list?.classList.contains('watchlist')).toBe(true);
    expect(container.textContent).toContain('On your watch-list (2)');
  });

  it('applies a preset by adding its codes, without duplicates', async () => {
    await saveSettings(withDefaults({ watchlist: ['E220'] }));
    await mount();
    await click(button('Add Sulphites'));
    const sulphites = presets.find((p) => p.id === 'sulphites')?.codes ?? [];
    const saved = (await loadSettings()).watchlist;
    expect(saved).toEqual(['E220', ...sulphites.filter((c) => c !== '220')]);
    expect(statuses()).toContain(`Added ${sulphites.length - 1} additives from Sulphites.`);

    await click(button('Add Sulphites'));
    expect((await loadSettings()).watchlist).toEqual(saved);
    expect(statuses()).toContain('Everything in Sulphites is already on your watch-list.');
  });

  it('starts with no preset applied', async () => {
    await mount();
    expect((await loadSettings()).watchlist).toEqual([]);
    expect(container.textContent).toContain('Your watch-list is empty.');
  });

  it('exports the watch-list as a JSON file', async () => {
    await saveSettings(withDefaults({ watchlist: ['102'] }));
    const download = vi.fn();
    await mount('chrome', stubs({ download }));
    await click(button('Export watch-list'));
    const [name, text] = download.mock.calls[0] ?? [];
    expect(name).toMatch(/^foodish-watch-list-\d{4}-\d{2}-\d{2}\.json$/);
    expect(JSON.parse(text as string).watchlist).toEqual(['102']);
  });

  async function importText(text: string) {
    const input = $<HTMLInputElement>('#watch-import') as HTMLInputElement;
    const file = { size: text.length, text: async () => text };
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await fire(input, 'change');
    await settle();
  }

  it('imports a valid file by adding its codes', async () => {
    await saveSettings(withDefaults({ watchlist: ['102'] }));
    await mount();
    await importText(exportWatchlist(['E102', '211']));
    expect((await loadSettings()).watchlist).toEqual(['102', '211']);
    expect(statuses()).toContain('Imported 1 additive.');
  });

  it('rejects a bad file and changes nothing', async () => {
    await saveSettings(withDefaults({ watchlist: ['102'] }));
    await mount();
    await importText('{"format":"foodish-watchlist","version":1,"watchlist":["tartrazine"]}');
    expect((await loadSettings()).watchlist).toEqual(['102']);
    expect(container.querySelector('.error')?.textContent).toContain('Nothing imported.');
    await importText('not json');
    expect(container.querySelector('.error')?.textContent).toContain('not valid JSON');
  });

  it('on Firefox, import from the popup opens the page in a tab', async () => {
    const deps = await mount('firefox');
    expect($('#watch-import')).toBeNull();
    await click(button('Import a watch-list…'));
    expect(deps.openInTab).toHaveBeenCalledOnce();
  });

  it('on Firefox, the page in a tab has the file picker', async () => {
    await mount('firefox', stubs(), true);
    expect($('#watch-import')).not.toBeNull();
  });
});

describe('thresholds', () => {
  it('saves the amber and red levels and the NOVA 4 choice', async () => {
    await mount();
    const amber = $<HTMLSelectElement>('#amber-level') as HTMLSelectElement;
    amber.value = '1';
    await fire(amber, 'change');
    expect(await loadSettings()).toMatchObject({ amberLevel: 1, redLevel: 3 });

    const red = $<HTMLSelectElement>('#red-level') as HTMLSelectElement;
    red.value = '2';
    await fire(red, 'change');
    expect(await loadSettings()).toMatchObject({ amberLevel: 1, redLevel: 2 });

    const nova = $<HTMLInputElement>('#nova4-amber') as HTMLInputElement;
    expect(nova.checked).toBe(true);
    nova.checked = false;
    await fire(nova, 'change');
    expect((await loadSettings()).nova4IsAmber).toBe(false);
  });

  it('keeps red at or above amber', async () => {
    await mount();
    const amber = $<HTMLSelectElement>('#amber-level') as HTMLSelectElement;
    amber.value = '3';
    await fire(amber, 'change');
    expect(await loadSettings()).toMatchObject({ amberLevel: 3, redLevel: 3 });
    const red = $<HTMLSelectElement>('#red-level') as HTMLSelectElement;
    red.value = '1';
    await fire(red, 'change');
    expect(await loadSettings()).toMatchObject({ amberLevel: 1, redLevel: 1 });
  });

  it('shows stored values, including settings saved under another version', async () => {
    await fakeBrowser.storage.local.set({
      'foodish:score:settings': { version: 2, amberLevel: 1, redLevel: 2, nova4IsAmber: false },
    });
    await mount();
    expect($('#amber-level option[selected]')?.getAttribute('value')).toBe('1');
    expect($('#red-level option[selected]')?.getAttribute('value')).toBe('2');
    expect($<HTMLInputElement>('#nova4-amber')?.checked).toBe(false);
  });
});

describe('data', () => {
  it('saves the contribute and error-count toggles on Chrome', async () => {
    await mount();
    const contribute = $<HTMLInputElement>('#contribute') as HTMLInputElement;
    expect(contribute.checked).toBe(true);
    contribute.checked = false;
    await fire(contribute, 'change');
    expect(await getContributeEnabled()).toBe(false);

    const errors = $<HTMLInputElement>('#error-counts') as HTMLInputElement;
    errors.checked = false;
    await fire(errors, 'change');
    expect(await getSendErrorCounts()).toBe(false);
  });

  it('on Firefox, points to about:addons instead of an error-count toggle', async () => {
    await mount('firefox');
    expect($('#error-counts')).toBeNull();
    expect($('#error-counts-firefox')?.textContent).toContain(
      'about:addons → Foodish → Permissions and data',
    );
  });

  it('resets the contributor ID only after an inline confirmation', async () => {
    const deps = await mount();
    await click(button('Reset contributor ID'));
    expect(deps.resetContributorId).not.toHaveBeenCalled();
    expect($('fieldset.confirm legend')?.textContent).toContain('Reset your contributor ID?');

    await click(button('Cancel'));
    expect(deps.resetContributorId).not.toHaveBeenCalled();
    expect($('fieldset.confirm')).toBeNull();

    await click(button('Reset contributor ID'));
    await click(button('Yes, reset it'));
    expect(deps.resetContributorId).toHaveBeenCalledOnce();
    expect(statuses()).toContain('Your contributor ID has been reset.');
  });

  it('reports a failed reset', async () => {
    await mount(
      'chrome',
      stubs({
        resetContributorId: vi.fn(async () => {
          throw new Error('storage');
        }),
      }),
    );
    await click(button('Reset contributor ID'));
    await click(button('Yes, reset it'));
    expect(statuses()).toContain('could not be reset');
  });

  it('shows the last sync time and syncs now', async () => {
    const deps = await mount();
    expect($('#sync-line')?.textContent).toContain('1,234 products');
    await click(button('Sync now'));
    expect(deps.syncNow).toHaveBeenCalledOnce();
    expect($('#sync-line')?.textContent).toContain('1,300 products');
    expect(statuses()).toContain('Product data is up to date.');
  });

  it('explains a skipped sync', async () => {
    await mount(
      'chrome',
      stubs({ syncNow: vi.fn(async () => ({ outcome: 'skipped' as const, status: STATUS })) }),
    );
    await click(button('Sync now'));
    expect(statuses()).toContain('Try again tomorrow.');
  });
});

describe('links', () => {
  it('links to the methodology, privacy and donate pages', async () => {
    await mount();
    const hrefs = [...container.querySelectorAll('nav a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual([LINKS.methodology, LINKS.privacy, LINKS.donate]);
    expect(LINKS).toEqual({
      methodology: 'https://foodish.fyi/methodology',
      privacy: 'https://foodish.fyi/privacy',
      donate: 'https://foodish.fyi/donate',
    });
  });
});
