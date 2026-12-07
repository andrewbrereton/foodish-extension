/**
 * List-page tile badges: on search, browse and specials pages, find each product tile with the
 * extract rules' `items` selectors, read its SKU, look the SKUs up in the local snapshot in one
 * batch, and put a small badge on each tile.
 *
 * Infinite scroll and SPA navigation are handled without re-scanning the page:
 *
 * - The page is scanned once per list-page navigation, and one MutationObserver watches only
 *   the results container. That is the first `resultsContainer` rule match that holds a tile
 *   (the main grid, so a carousel or sponsored strip that renders first can't capture the
 *   observer), else the tiles' lowest common ancestor. Until any tile exists (Woolworths
 *   renders its results client-side) the observer watches <body>, and narrows as soon as
 *   tiles appear. If it narrowed to the tiles' ancestor and a rule's container later fills
 *   in, the once-a-second check below switches to it.
 * - Mutation records only queue the nodes they added (plus, for in-place changes, the node
 *   they touched). After a short debounce, only those nodes are searched for tiles: a node
 *   that is a tile, tiles inside it, or the tile it was added into. Nothing else is re-read.
 * - A processed tile is marked `data-foodish-sku="<sku>"` and skipped while it still shows
 *   that SKU and its badge. A recycled tile (its product link changes) or a tile whose badge
 *   the site's re-render removed is processed again.
 * - If the results container itself is replaced (a new search rendered without a URL change),
 *   a once-a-second isConnected check starts over.
 */
import { storage } from 'wxt/utils/storage';
import type { Retailer, SnapshotRecord } from '@/src/contract';
import {
  type ExtractRules,
  findBadgeAnchor,
  itemSelectors,
  type PageSnapshot,
  readItemFields,
  resultsContainerSelectors,
} from '@/src/extract';
import { DEFAULT_SETTINGS, type ScoreSettings } from '@/src/score';
import { lookupBySkus, MAX_BATCH_SKUS } from '@/src/store';
import { loadSettings, SETTINGS_STORAGE_KEY } from '@/src/store/settings';
import type { RecordLookup } from '@/src/ui/panel/model';
import { badgeModel, type ScoredRecord, scoreRecord } from './model';
import { BADGE_TAG, createBadge, placeBadge, removeBadge, updateBadge } from './render';

/** The data attribute that marks a processed tile, holding the SKU it was processed for. */
export const PROCESSED_ATTR = 'data-foodish-sku';

export interface ListBadgeDeps {
  doc: Document;
  /** One entry per SKU, in order. Throws if the store can't answer (badges show unavailable). */
  lookupMany: (retailer: Retailer, skus: string[]) => Promise<(SnapshotRecord | null)[]>;
  getSettings: () => Promise<ScoreSettings>;
  /** Calls back when the stored settings change; returns an unwatch function. */
  watchSettings: (onChange: () => void) => () => void;
  /** Rules to use; defaults to the active rules at each call. */
  rules?: ExtractRules;
  MutationObserver?: typeof MutationObserver;
  /** Quiet period after the last mutation before processing. Default 100 ms. */
  debounceMs?: number;
  /** Longest a mutation waits while mutations keep coming. Default 500 ms. */
  maxWaitMs?: number;
  /** How often to check that the results container is still in the page. Default 1000 ms. */
  containerCheckMs?: number;
}

export interface ListBadges {
  /** Call with each page snapshot (startPageWatcher's onPage). */
  update(snapshot: PageSnapshot): void;
  /** Process queued mutations now. Resolves when their badges are drawn. For tests. */
  flush(): Promise<void>;
  dispose(): void;
}

interface Tracked {
  sku: string;
  host: HTMLElement | null;
}

/** Lowest common ancestor of two elements (both in the same document). */
function commonAncestor(a: Element, b: Element): Element | null {
  let node: Element | null = a;
  while (node && !node.contains(b)) node = node.parentElement;
  return node;
}

function queryOne(root: ParentNode, selector: string): Element | null {
  try {
    return root.querySelector(selector);
  } catch {
    return null; // an invalid selector in remote rules
  }
}

function queryAll(root: ParentNode, selector: string): Element[] {
  try {
    return [...root.querySelectorAll(selector)];
  } catch {
    return []; // an invalid selector in remote rules
  }
}

function matches(el: Element, selector: string): boolean {
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}

function closest(el: Element | null, selector: string): Element | null {
  try {
    return el?.closest(selector) ?? null;
  } catch {
    return null;
  }
}

const isElement = (n: Node): n is Element => n.nodeType === 1;
const isBadge = (n: Node): boolean => isElement(n) && n.localName === BADGE_TAG;

export function createListBadges(
  retailer: Retailer,
  overrides: Partial<ListBadgeDeps> = {},
): ListBadges {
  const deps: ListBadgeDeps = {
    doc: document,
    lookupMany: lookupBySkus,
    getSettings: loadSettings,
    watchSettings: (onChange) => storage.watch(SETTINGS_STORAGE_KEY, onChange),
    ...overrides,
  };
  const MO = deps.MutationObserver ?? globalThis.MutationObserver;
  const debounceMs = deps.debounceMs ?? 100;
  const maxWaitMs = deps.maxWaitMs ?? 500;
  const containerCheckMs = deps.containerCheckMs ?? 1000;

  const tracked = new Map<Element, Tracked>();
  const hostTile = new WeakMap<Element, Element>();
  /** Snapshot lookups by SKU for this page visit ('unavailable' is not cached). */
  const records = new Map<string, SnapshotRecord | null>();
  /** Parse and NOVA results by listing version, independent of the settings. */
  const scored = new Map<string, ScoredRecord>();

  let active = false;
  let settings: ScoreSettings | null = null;
  let unwatch: (() => void) | null = null;
  /** The items selector in use, once a tile has been seen; until then every rule is tried. */
  let selector: string | null = null;
  let container: Element | null = null;
  /** Whether `container` came from a resultsContainer rule (else the tiles' ancestor). */
  let fromRule = false;
  let observer: MutationObserver | null = null;
  let checkTimer: ReturnType<typeof setInterval> | undefined;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let maxWaitTimer: ReturnType<typeof setTimeout> | undefined;
  /** Added nodes: searched for tiles within, and for the tile they sit in. */
  const added = new Set<Element>();
  /** Changed nodes: only the tile they sit in. */
  const touched = new Set<Element>();
  let sawRemovals = false;
  let running: Promise<void> = Promise.resolve();
  /** Bumped on every (re)start and stop, so late lookups from a previous page are dropped. */
  let generation = 0;

  const rulesSelectors = () => itemSelectors(retailer, 'list', deps.rules);
  /** The first resultsContainer rule match that holds a tile, or null. */
  function ruleContainer(): Element | null {
    const tileSelectors = selector ? [selector] : rulesSelectors();
    for (const sel of resultsContainerSelectors(retailer, deps.rules)) {
      const el = queryOne(deps.doc, sel);
      if (el && tileSelectors.some((t) => queryOne(el, t))) return el;
    }
    return null;
  }
  const settingsNow = () => settings ?? { ...DEFAULT_SETTINGS, watchlist: [] };

  function render(tile: Element, entry: Tracked, lookup: RecordLookup) {
    let cached: ScoredRecord | undefined;
    if (lookup && lookup !== 'unavailable') {
      const key = `${lookup.key}|${lookup.contentHash}`;
      cached = scored.get(key);
      if (!cached) {
        cached = scoreRecord(lookup);
        scored.set(key, cached);
      }
    }
    const model = badgeModel(lookup, settingsNow(), cached);
    if (entry.host?.isConnected) {
      updateBadge(entry.host, model);
      return;
    }
    // A badge the site's re-render removed: release the link it described, if any.
    if (entry.host) removeBadge(entry.host);
    const anchor = findBadgeAnchor(tile, retailer, deps.rules);
    const host = createBadge(deps.doc, model, anchor ? anchor.position : 'corner');
    placeBadge(host, tile, anchor);
    entry.host = host;
    hostTile.set(host, tile);
  }

  /** Tiles in the queued nodes: each node itself, tiles inside it, or the tile around it. */
  function collectTiles(): Element[] {
    const tiles = new Set<Element>();
    const selectors = selector ? [selector] : rulesSelectors();
    for (const sel of selectors) {
      for (const node of added) {
        if (!node.isConnected) continue;
        if (matches(node, sel)) tiles.add(node);
        else {
          const around = closest(node.parentElement, sel);
          if (around) tiles.add(around);
        }
        for (const t of queryAll(node, sel)) tiles.add(t);
      }
      for (const node of touched) {
        const around = node.isConnected ? closest(node, sel) : null;
        if (around) tiles.add(around);
      }
      if (tiles.size > 0) {
        selector = sel;
        break;
      }
    }
    added.clear();
    touched.clear();
    return [...tiles];
  }

  /** Read each tile's SKU, mark it, look up the new SKUs in one batch, and draw badges. */
  async function processTiles(tiles: Element[]) {
    const gen = generation;
    const todo: [Element, Tracked][] = [];
    for (const tile of tiles) {
      if (!tile.isConnected) continue;
      const sku = readItemFields(tile, retailer, 'list', ['sku'], deps.rules).fields.sku;
      if (!sku) continue; // not rendered yet: picked up again when its content arrives
      const entry = tracked.get(tile);
      if (entry && entry.sku === sku && entry.host?.isConnected) continue;
      const next: Tracked = { sku, host: entry?.host ?? null };
      tracked.set(tile, next);
      tile.setAttribute(PROCESSED_ATTR, sku);
      todo.push([tile, next]);
    }
    if (todo.length === 0) return;

    const unknown = [...new Set(todo.map(([, e]) => e.sku))].filter((s) => !records.has(s));
    const unavailable = new Set<string>();
    for (let i = 0; i < unknown.length; i += MAX_BATCH_SKUS) {
      const chunk = unknown.slice(i, i + MAX_BATCH_SKUS);
      try {
        const found = await deps.lookupMany(retailer, chunk);
        chunk.forEach((sku, j) => {
          records.set(sku, found[j] ?? null);
        });
      } catch {
        for (const sku of chunk) unavailable.add(sku);
      }
    }
    if (gen !== generation) return;
    for (const [tile, entry] of todo) {
      if (tracked.get(tile) !== entry || !tile.isConnected) continue;
      render(
        tile,
        entry,
        unavailable.has(entry.sku) ? 'unavailable' : (records.get(entry.sku) ?? null),
      );
    }
  }

  function prune() {
    for (const [tile, entry] of tracked) {
      if (!tile.isConnected) tracked.delete(tile);
      else if (entry.host && !entry.host.isConnected) touched.add(tile);
    }
  }

  function observe(target: Element, scoped: boolean) {
    observer?.disconnect();
    container = scoped ? target : null;
    observer = MO ? new MO(onMutations) : null;
    observer?.observe(target, {
      childList: true,
      subtree: true,
      // A recycled tile keeps its element and changes its product link.
      ...(scoped ? { attributes: true, attributeFilter: ['href'] } : {}),
    });
  }

  /** Narrow the observer to the rules' results container, else the tiles' common ancestor. */
  function scopeTo(tiles: Element[]) {
    const results = ruleContainer();
    if (results) {
      fromRule = true;
      if (results !== container) observe(results, true);
      return;
    }
    fromRule = false;
    const first = tiles[0];
    const last = tiles[tiles.length - 1];
    if (!first || !last) return;
    let target = first === last ? first.parentElement : commonAncestor(first, last);
    if (target === first) target = first.parentElement;
    if (target && target !== container) observe(target, true);
  }

  function onMutations(mutations: MutationRecord[]) {
    let queued = false;
    for (const m of mutations) {
      if (m.type === 'attributes') {
        if (isElement(m.target)) touched.add(m.target);
        queued = true;
        continue;
      }
      for (const n of m.addedNodes) {
        if (isBadge(n)) continue;
        if (isElement(n)) added.add(n);
        else if (isElement(m.target)) touched.add(m.target); // text filled in
        queued = true;
      }
      for (const n of m.removedNodes) {
        if (!isBadge(n)) {
          sawRemovals = true;
          continue;
        }
        // The site re-rendered over our badge: put it back if the tile is still there.
        const tile = hostTile.get(n as Element);
        if (tile?.isConnected) {
          touched.add(tile);
          queued = true;
        }
      }
    }
    if (queued) schedule();
  }

  function schedule() {
    if (!active) return;
    if (debounceTimer !== undefined) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(runFlush, debounceMs);
    maxWaitTimer ??= setTimeout(runFlush, maxWaitMs);
  }

  function runFlush() {
    if (debounceTimer !== undefined) clearTimeout(debounceTimer);
    if (maxWaitTimer !== undefined) clearTimeout(maxWaitTimer);
    debounceTimer = undefined;
    maxWaitTimer = undefined;
    running = running.then(flushNow, flushNow);
    return running;
  }

  async function flushNow() {
    if (!active) return;
    if (sawRemovals) {
      sawRemovals = false;
      prune();
    }
    if (added.size === 0 && touched.size === 0) return;
    const tiles = collectTiles();
    if (tiles.length > 0 && !container) scopeTo(tiles);
    await processTiles(tiles);
  }

  /** Scan the page once and start observing. Tiles already badged for their SKU are skipped. */
  function start() {
    generation++;
    active = true;
    selector = null;
    added.clear();
    touched.clear();
    const body = deps.doc.body;
    if (!body) return;
    let tiles: Element[] = [];
    for (const sel of rulesSelectors()) {
      tiles = queryAll(deps.doc, sel);
      if (tiles.length > 0) {
        selector = sel;
        break;
      }
    }
    container = null;
    fromRule = false;
    if (tiles.length > 0) scopeTo(tiles);
    else observe(body, false);
    if (checkTimer === undefined) {
      checkTimer = setInterval(() => {
        if (!active || !container) return;
        if (!container.isConnected) start();
        // Narrowed to the first tiles (say, a carousel) before the main grid had any.
        else if (!fromRule) {
          const results = ruleContainer();
          if (results && results !== container) start();
        }
      }, containerCheckMs);
    }
    const gen = generation;
    running = running.then(async () => {
      settings ??= await deps.getSettings();
      unwatch ??= deps.watchSettings(() => void reloadSettings());
      if (gen === generation) await processTiles(tiles);
    });
  }

  async function reloadSettings() {
    settings = await deps.getSettings();
    if (!active) return;
    for (const [tile, entry] of tracked) {
      const record = records.get(entry.sku);
      if (record !== undefined && entry.host?.isConnected) render(tile, entry, record);
    }
  }

  /** Stop observing and remove every badge and mark. */
  function stop() {
    generation++;
    active = false;
    observer?.disconnect();
    observer = null;
    container = null;
    if (checkTimer !== undefined) clearInterval(checkTimer);
    if (debounceTimer !== undefined) clearTimeout(debounceTimer);
    if (maxWaitTimer !== undefined) clearTimeout(maxWaitTimer);
    checkTimer = debounceTimer = maxWaitTimer = undefined;
    added.clear();
    touched.clear();
    for (const [tile, entry] of tracked) {
      if (entry.host) removeBadge(entry.host);
      tile.removeAttribute(PROCESSED_ATTR);
    }
    tracked.clear();
    records.clear();
  }

  return {
    update(snapshot) {
      if (snapshot.page?.retailer === retailer && snapshot.page.pageType === 'list') start();
      else if (active) stop();
    },
    async flush() {
      await running;
      await runFlush();
    },
    dispose() {
      stop();
      unwatch?.();
      unwatch = null;
    },
  };
}
