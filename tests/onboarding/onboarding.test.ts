/**
 * The onboarding screen, rendered with Preact into a linkedom document. Settings go through
 * the real storage-backed get/set (fakeBrowser), so these tests also check what persists.
 */
import { parseHTML } from 'linkedom';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { getContributeEnabled, setContributeEnabled } from '../../src/contribute/settings';
import {
  defaultSettings,
  Onboarding,
  type OnboardingSettings,
  PRIVACY_POLICY_URL,
} from '../../src/onboarding/Onboarding';
import { getSendErrorCounts, setSendErrorCounts } from '../../src/telemetry/consent';

let container: HTMLElement;

/** linkedom has no `checked` property on inputs; give it one, as a browser would. */
function shimChecked(win: { HTMLInputElement: { prototype: object } }) {
  const proto = win.HTMLInputElement.prototype;
  if (Object.hasOwn(proto, 'checked')) return;
  const state = new WeakMap<object, boolean>();
  Object.defineProperty(proto, 'checked', {
    configurable: true,
    get(this: Element) {
      return state.get(this) ?? this.hasAttribute('checked');
    },
    set(this: Element, value: unknown) {
      state.set(this, Boolean(value));
    },
  });
}

beforeEach(() => {
  fakeBrowser.reset();
  const { window, document } = parseHTML(
    '<!doctype html><html><body><div id="app"></div></body></html>',
  );
  shimChecked(window as never);
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', document);
  container = document.getElementById('app') as unknown as HTMLElement;
});

afterEach(() => {
  render(null, container);
  vi.unstubAllGlobals();
});

async function mount(
  browserName: string,
  opts: { settings?: OnboardingSettings; close?: () => void } = {},
) {
  await act(async () => {
    render(h(Onboarding, { browser: browserName, ...opts }), container);
  });
  // Let the settings load and the re-render settle.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const $ = <T extends Element = HTMLElement>(selector: string) =>
  container.querySelector(selector) as T | null;

function checkbox(id: string) {
  return $<HTMLInputElement>(`input#${id}`);
}

async function toggle(input: HTMLInputElement) {
  await act(async () => {
    input.checked = !input.checked;
    input.dispatchEvent(new window.Event('change', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function clickDone() {
  await act(async () => {
    $<HTMLButtonElement>('button')?.dispatchEvent(new window.Event('click', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe('onboarding on Chrome', () => {
  it('shows both choices pre-ticked, with labels', async () => {
    await mount('chrome');
    const contribute = checkbox('contribute');
    const errorCounts = checkbox('error-counts');
    expect(contribute?.checked).toBe(true);
    expect(errorCounts?.checked).toBe(true);
    expect($('label[for="contribute"]')?.textContent).toBe(
      'Share new or changed product data to help keep Foodish accurate',
    );
    expect($('label[for="error-counts"]')?.textContent).toBe('Send anonymous error counts');
    expect($('#error-counts-firefox')).toBeNull();
  });

  it('shows the data table and the privacy policy link', async () => {
    await mount('chrome');
    const rows = [...container.querySelectorAll('tbody th')].map((th) => th.textContent);
    expect(rows).toEqual([
      'Product record (identity, ingredients, nutrition)',
      'Confirmation that a pending record matches',
      'Count of page fields Foodish failed to read',
      'Daily dataset download',
    ]);
    expect(container.textContent).toContain('“Send anonymous error counts” is on (the default)');
    expect($('a')?.getAttribute('href')).toBe(PRIVACY_POLICY_URL);
  });

  it('saves each change straight away', async () => {
    await mount('chrome');
    await toggle(checkbox('contribute') as HTMLInputElement);
    expect(await getContributeEnabled()).toBe(false);
    expect(await getSendErrorCounts()).toBe(true);

    await toggle(checkbox('error-counts') as HTMLInputElement);
    expect(await getSendErrorCounts()).toBe(false);

    await toggle(checkbox('contribute') as HTMLInputElement);
    expect(await getContributeEnabled()).toBe(true);
  });

  it('shows stored choices when reopened', async () => {
    await setContributeEnabled(false);
    await setSendErrorCounts(false);
    await mount('chrome');
    expect(checkbox('contribute')?.checked).toBe(false);
    expect(checkbox('error-counts')?.checked).toBe(false);
  });

  it('Done saves what is shown, then closes', async () => {
    const close = vi.fn();
    await mount('chrome', { close });
    await clickDone();
    expect(close).toHaveBeenCalledOnce();
    const local = await fakeBrowser.storage.local.get(null);
    expect(local).toMatchObject({
      'foodish:contribute:enabled': true,
      'foodish:telemetry:sendErrorCounts': true,
    });
  });

  it('reports a failed save and stays open', async () => {
    const close = vi.fn();
    const settings: OnboardingSettings = {
      ...defaultSettings,
      setContribute: () => Promise.reject(new Error('storage full')),
    };
    await mount('chrome', { settings, close });
    await clickDone();
    expect(close).not.toHaveBeenCalled();
    expect($('[role="alert"]')?.textContent).toContain('could not be saved');
  });
});

describe('onboarding on Firefox', () => {
  it('shows the contribution choice and explains where error counts are set', async () => {
    await mount('firefox');
    expect(checkbox('contribute')?.checked).toBe(true);
    expect(checkbox('error-counts')).toBeNull();
    const note = $('#error-counts-firefox')?.textContent ?? '';
    expect(note).toContain('Firefox’s install prompt');
    expect(note).toContain('about:addons → Foodish → Permissions and data');
    expect(container.textContent).toContain('“technical and interaction data” choice when you');
  });

  it('saves the contribution choice and never writes the Chrome error-count setting', async () => {
    const close = vi.fn();
    await mount('firefox', { close });
    await toggle(checkbox('contribute') as HTMLInputElement);
    await clickDone();
    expect(await getContributeEnabled()).toBe(false);
    const local = await fakeBrowser.storage.local.get(null);
    expect(local).not.toHaveProperty('foodish:telemetry:sendErrorCounts');
    expect(close).toHaveBeenCalledOnce();
  });
});
