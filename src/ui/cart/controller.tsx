/**
 * Cart summary lifecycle for a content script.
 *
 * Both carts are drawers that exist only while open, on any page, and the URL never changes
 * (the Coles trolley drawer; the Woolworths side cart, whose /shop/cart redirects to /). So
 * on every page of the retailer one MutationObserver watches <body>, but its callback only checks whether the cart root (the `cartRoot` rule) has appeared or gone;
 * it does no work while the root it knows about is still in the page. Once the root is there,
 * a second observer scoped to it (plus a `change` listener, because choosing a quantity
 * changes a select's or input's value property without any mutation) re-reads the lines. Both are
 * debounced. On a cart route (/checkout) with no `cartRoot` match, lines found anywhere on the
 * page are read the same way (read-only: nothing on the page is changed except our host).
 *
 * Lines are read with the extract rules, looked up in the local snapshot through the
 * background (a runtime message, not a network call), and summarised on the device. Nothing
 * about the cart is sent anywhere (AGENTS.md non-negotiable 1).
 */
import { render } from 'preact';
import { storage } from 'wxt/utils/storage';
import type { Retailer, SnapshotRecord } from '@/src/contract';
import {
  applyItemRules,
  cartPriceIs,
  cartRootSelectors,
  type ExtractRules,
  findCartSummaryAnchor,
  type ItemResult,
  type PageSnapshot,
  type PanelPlacement,
} from '@/src/extract';
import { DEFAULT_SETTINGS, type ScoreSettings } from '@/src/score';
import { lookupBySkus, MAX_BATCH_SKUS } from '@/src/store';
import { loadSettings, SETTINGS_STORAGE_KEY } from '@/src/store/settings';
import { type ScoredRecord, scoreRecord } from '@/src/ui/badges/model';
import type { RecordLookup } from '@/src/ui/panel/model';
import { CartSummary } from './CartSummary';
import { buildCartSummary } from './model';

export const CART_SUMMARY_TAG = 'foodish-cart-summary';

export interface CartSummaryDeps {
  doc: Document;
  /** One entry per SKU, in order. Throws if the store can't answer (lines show unavailable). */
  lookupMany: (retailer: Retailer, skus: string[]) => Promise<(SnapshotRecord | null)[]>;
  getSettings: () => Promise<ScoreSettings>;
  /** Calls back when the stored settings change; returns an unwatch function. */
  watchSettings: (onChange: () => void) => () => void;
  /** Rules to use; defaults to the active rules at each call. */
  rules?: ExtractRules;
  MutationObserver?: typeof MutationObserver;
  /** Quiet period after the last change before re-reading the cart. Default 150 ms. */
  debounceMs?: number;
}

export interface CartSummaryController {
  /** Call with each page snapshot (startPageWatcher's onPage). */
  update(snapshot: PageSnapshot): void;
  /** Re-read the cart now. Resolves when the summary is drawn. For tests. */
  flush(): Promise<void>;
  dispose(): void;
}

function queryOne(root: ParentNode, selector: string): Element | null {
  try {
    return root.querySelector(selector);
  } catch {
    return null; // an invalid selector in remote rules
  }
}

/** What the summary shows depends on these; unchanged lines and settings need no redraw. */
function signature(items: ItemResult[]): string {
  return JSON.stringify(
    items.map(({ fields: f, approximate }) => [
      f.sku,
      f.name,
      f.quantity,
      f.price,
      f.packSize,
      approximate,
    ]),
  );
}

function place(host: HTMLElement, placement: PanelPlacement | null, doc: Document) {
  if (!placement) {
    doc.body.append(host);
    return;
  }
  const { element, position } = placement;
  if (position === 'before') element.before(host);
  else if (position === 'first') element.prepend(host);
  else if (position === 'last') element.append(host);
  else element.after(host);
}

export function createCartSummary(
  retailer: Retailer,
  overrides: Partial<CartSummaryDeps> = {},
): CartSummaryController {
  const deps: CartSummaryDeps = {
    doc: document,
    lookupMany: lookupBySkus,
    getSettings: loadSettings,
    watchSettings: (onChange) => storage.watch(SETTINGS_STORAGE_KEY, onChange),
    ...overrides,
  };
  const MO = deps.MutationObserver ?? globalThis.MutationObserver;
  const debounceMs = deps.debounceMs ?? 150;

  /** Snapshot lookups by SKU ('unavailable' is not cached). */
  const records = new Map<string, SnapshotRecord | null>();
  const scored = new Map<string, ScoredRecord>();
  const scoreCached = (r: SnapshotRecord): ScoredRecord => {
    const key = `${r.key}|${r.contentHash}`;
    let s = scored.get(key);
    if (!s) {
      s = scoreRecord(r);
      scored.set(key, s);
    }
    return s;
  };

  let active = false;
  let onCartRoute = false;
  let settings: ScoreSettings | null = null;
  let unwatch: (() => void) | null = null;
  let bodyObserver: MutationObserver | null = null;
  let rootObserver: MutationObserver | null = null;
  let root: Element | null = null;
  let host: HTMLElement | null = null;
  let mount: HTMLElement | null = null;
  let drawn: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> = Promise.resolve();
  let generation = 0;

  const isOurs = (n: Node) => n === host;

  function schedule() {
    if (!active) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(runCheck, debounceMs);
  }

  function runCheck() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const run = () => check();
    running = running.then(run, run);
    return running;
  }

  /** The body observer: only whether the cart root appeared or went. */
  function onBodyMutations(mutations: MutationRecord[]) {
    if (root?.isConnected) return; // the root observer handles changes inside it
    if (root) {
      schedule(); // the root was removed (the drawer closed)
      return;
    }
    for (const m of mutations) {
      for (const n of m.addedNodes) {
        if (n.nodeType === 1 && !isOurs(n)) {
          schedule();
          return;
        }
      }
    }
  }

  function onRootMutations(mutations: MutationRecord[]) {
    const ours = mutations.every(
      (m) =>
        m.type === 'childList' &&
        [...m.addedNodes, ...m.removedNodes].every(isOurs) &&
        m.addedNodes.length + m.removedNodes.length > 0,
    );
    if (!ours) schedule();
  }

  function findRoot(): Element | null {
    for (const sel of cartRootSelectors(retailer, deps.rules)) {
      const el = queryOne(deps.doc, sel);
      if (el) return el;
    }
    // Checkout review pages: no drawer, but the lines may be on the page itself.
    if (onCartRoute && applyItemRules(deps.doc, retailer, 'cart', deps.rules).items.length > 0) {
      return deps.doc.body;
    }
    return null;
  }

  function watchRoot(next: Element | null) {
    if (next === root) return;
    rootObserver?.disconnect();
    rootObserver = null;
    root?.removeEventListener('change', schedule, true);
    root = next;
    if (!root) return;
    rootObserver = MO ? new MO(onRootMutations) : null;
    rootObserver?.observe(root, { childList: true, subtree: true, characterData: true });
    root.addEventListener('change', schedule, true);
  }

  function removeSummary() {
    if (mount) render(null, mount);
    host?.remove();
    host = null;
    mount = null;
    drawn = null;
  }

  async function lookUp(skus: string[]): Promise<Set<string>> {
    const unavailable = new Set<string>();
    const todo = [...new Set(skus)].filter((s) => !records.has(s));
    for (let i = 0; i < todo.length; i += MAX_BATCH_SKUS) {
      const chunk = todo.slice(i, i + MAX_BATCH_SKUS);
      try {
        const found = await deps.lookupMany(retailer, chunk);
        chunk.forEach((sku, j) => {
          records.set(sku, found[j] ?? null);
        });
      } catch {
        for (const sku of chunk) unavailable.add(sku);
      }
    }
    return unavailable;
  }

  async function check(force = false) {
    if (!active) return;
    const gen = generation;
    const next = findRoot();
    watchRoot(next);
    if (!next) {
      removeSummary();
      return;
    }
    const { items } = applyItemRules(next, retailer, 'cart', deps.rules);
    if (items.length === 0) {
      removeSummary();
      return;
    }
    const sig = signature(items);
    if (!force && sig === drawn && host?.isConnected) return;

    settings ??= await deps.getSettings();
    unwatch ??= deps.watchSettings(() => {
      settings = null;
      running = running.then(() => check(true));
    });
    const skus = items.map((i) => i.fields.sku).filter((s): s is string => s !== undefined);
    const unavailable = await lookUp(skus);
    if (gen !== generation || !active) return;

    const lookups = new Map<string, RecordLookup>();
    for (const sku of skus) {
      lookups.set(sku, unavailable.has(sku) ? 'unavailable' : (records.get(sku) ?? null));
    }
    const model = buildCartSummary(
      items,
      lookups,
      settings ?? { ...DEFAULT_SETTINGS, watchlist: [] },
      cartPriceIs(retailer, deps.rules),
      scoreCached,
    );
    const placement = findCartSummaryAnchor(
      deps.doc,
      retailer,
      next === deps.doc.body ? null : next,
      deps.rules,
    );
    if (!host?.isConnected) {
      removeSummary();
      host = deps.doc.createElement(CART_SUMMARY_TAG);
      const shadow = host.attachShadow({ mode: 'open' });
      mount = deps.doc.createElement('div');
      shadow.append(mount);
      place(host, placement, deps.doc);
    }
    if (mount) render(<CartSummary model={model} floating={placement === null} />, mount);
    drawn = sig;
  }

  function start() {
    if (active) return;
    active = true;
    generation++;
    const body = deps.doc.body;
    if (!body) return;
    bodyObserver = MO ? new MO(onBodyMutations) : null;
    bodyObserver?.observe(body, { childList: true, subtree: true });
    void runCheck();
  }

  function stop() {
    active = false;
    generation++;
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    bodyObserver?.disconnect();
    bodyObserver = null;
    watchRoot(null);
    removeSummary();
  }

  return {
    update(snapshot) {
      if (snapshot.page?.retailer !== retailer) {
        stop();
        return;
      }
      onCartRoute = snapshot.page.pageType === 'cart';
      if (active) schedule();
      else start();
    },
    async flush() {
      await running;
      await runCheck();
    },
    dispose() {
      stop();
      unwatch?.();
      unwatch = null;
    },
  };
}
