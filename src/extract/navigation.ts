/**
 * Client-side navigation observer. Coles and Woolworths are single-page apps, so a product
 * page can replace a list page without a page load.
 *
 * Patching history.pushState from the content script doesn't work: the script runs in an
 * isolated world and the page calls its own copy of `history`. Instead this watches two
 * signals: a poll (every 500 ms) of the page's signature (the URL, the `<title>` and the
 * text of every `<script type="application/ld+json">`), and `popstate`. Any signal
 * (re)starts a short debounce; when it settles, onPageChange fires if the signature
 * differs from the last time it fired. The title and JSON-LD parts catch an SPA that
 * updates the URL first and the product data a moment later.
 *
 * There is no MutationObserver (#42). One on the whole document with `characterData` ran
 * on every text change of a busy page. The fixtures from #2 have the JSON-LD in `<head>`,
 * but they are minimised excerpts, so rather than rely on where the live sites put it,
 * the poll reads it wherever it is: a few small scripts every 500 ms.
 */

export interface NavigationOptions {
  onPageChange: (href: string) => void;
  /** Poll interval. Default 500 ms. */
  pollMs?: number;
  /** Quiet period after the last signal before checking. Default 250 ms. */
  debounceMs?: number;
  /** For tests; defaults to the content script's window. */
  win?: Pick<Window, 'location' | 'document' | 'addEventListener' | 'removeEventListener'>;
}

export interface NavigationWatcher {
  dispose(): void;
}

const LD_JSON = 'script[type="application/ld+json"]';

/** Start watching. The current page is the baseline: onPageChange doesn't fire for it. */
export function watchNavigation(options: NavigationOptions): NavigationWatcher {
  const win = options.win ?? window;
  const pollMs = options.pollMs ?? 500;
  const debounceMs = options.debounceMs ?? 250;

  const signature = (): string => {
    const doc = win.document;
    const ld = [...doc.querySelectorAll(LD_JSON)].map((s) => s.textContent ?? '');
    return [win.location.href, doc.title, ...ld].join('\u0000');
  };

  let lastFired = signature();
  let lastPolled = lastFired;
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
    const sig = signature();
    if (sig !== lastPolled) {
      lastPolled = sig;
      schedule();
    }
  }, pollMs);

  win.addEventListener('popstate', schedule);

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      clearInterval(poll);
      if (timer !== undefined) clearTimeout(timer);
      win.removeEventListener('popstate', schedule);
    },
  };
}
