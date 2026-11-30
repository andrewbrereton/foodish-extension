/**
 * Client-side navigation observer. Coles and Woolworths are single-page apps, so a product
 * page can replace a list page without a page load.
 *
 * Patching history.pushState from the content script doesn't work: the script runs in an
 * isolated world and the page calls its own copy of `history`. Instead this watches three
 * signals: a URL poll (every 500 ms), `popstate`, and DOM mutations of the `<title>` or a
 * `<script type="application/ld+json">`. Any signal (re)starts a short debounce; when it
 * settles, onPageChange fires if the URL, the title or the JSON-LD differs from the last
 * time it fired. The JSON-LD and title checks catch an SPA that updates the URL first and
 * the product data a moment later.
 */

export interface NavigationOptions {
  onPageChange: (href: string) => void;
  /** URL poll interval. Default 500 ms. */
  pollMs?: number;
  /** Quiet period after the last signal before checking. Default 250 ms. */
  debounceMs?: number;
  /** For tests; defaults to the content script's window. */
  win?: Pick<Window, 'location' | 'document' | 'addEventListener' | 'removeEventListener'>;
  /** For tests; defaults to the global MutationObserver. */
  MutationObserver?: typeof MutationObserver;
}

export interface NavigationWatcher {
  dispose(): void;
}

const LD_JSON = 'script[type="application/ld+json"]';

function isWatched(node: Node | null): boolean {
  const el = node && node.nodeType === 1 ? (node as Element) : (node?.parentElement ?? null);
  if (!el) return false;
  if (el.nodeName === 'TITLE') return true;
  return el.nodeName === 'SCRIPT' && el.getAttribute('type') === 'application/ld+json';
}

/** An added or removed node may be a wrapper (a React subtree) holding a JSON-LD script. */
function holdsWatched(node: Node): boolean {
  if (isWatched(node)) return true;
  return node.nodeType === 1 && (node as Element).querySelector(LD_JSON) !== null;
}

function relevant(records: MutationRecord[]): boolean {
  for (const r of records) {
    if (isWatched(r.target)) return true;
    for (const n of r.addedNodes) if (holdsWatched(n)) return true;
    for (const n of r.removedNodes) if (holdsWatched(n)) return true;
  }
  return false;
}

/** Start watching. The current page is the baseline: onPageChange doesn't fire for it. */
export function watchNavigation(options: NavigationOptions): NavigationWatcher {
  const win = options.win ?? window;
  const pollMs = options.pollMs ?? 500;
  const debounceMs = options.debounceMs ?? 250;
  const MO = options.MutationObserver ?? globalThis.MutationObserver;

  const signature = (): string => {
    const doc = win.document;
    const ld = [...doc.querySelectorAll(LD_JSON)].map((s) => s.textContent ?? '');
    return [win.location.href, doc.title, ...ld].join('\u0000');
  };

  let lastFired = signature();
  let lastHref = win.location.href;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const check = () => {
    timer = undefined;
    if (disposed) return;
    const sig = signature();
    if (sig === lastFired) return;
    lastFired = sig;
    options.onPageChange(win.location.href);
  };

  const schedule = () => {
    if (disposed) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(check, debounceMs);
  };

  const poll = setInterval(() => {
    const href = win.location.href;
    if (href !== lastHref) {
      lastHref = href;
      schedule();
    }
  }, pollMs);

  win.addEventListener('popstate', schedule);

  const observer = MO
    ? new MO((records) => {
        if (relevant(records)) schedule();
      })
    : undefined;
  observer?.observe(win.document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      clearInterval(poll);
      if (timer !== undefined) clearTimeout(timer);
      win.removeEventListener('popstate', schedule);
      observer?.disconnect();
    },
  };
}
