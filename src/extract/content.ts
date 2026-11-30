/**
 * Shared content-script wiring for page detection and identity extraction. In development
 * builds it logs what it found with console.debug; `onPage` hands each snapshot to the UI.
 */
import type { Retailer } from '@/src/contract';
import { findProduct, type ProductIdentity } from './jsonld';
import { watchNavigation } from './navigation';
import { detectPage, type PageInfo } from './page';

/** Log detection results. On in `pnpm dev` builds only. */
const DEBUG = import.meta.env.DEV;

export interface PageSnapshot {
  page: PageInfo | null;
  /** Product pages only. The URL SKU fills in a missing JSON-LD sku. */
  identity?: ProductIdentity;
}

/** Detect the current page and, on a product page, read its identity. */
export function inspectPage(href: string, doc: Document, retailer: Retailer): PageSnapshot {
  const page = detectPage(href, doc);
  if (page?.retailer !== retailer || page.pageType !== 'product') return { page };
  const found = findProduct(doc, retailer) ?? {};
  const sku = found.sku ?? page.sku;
  return { page, identity: sku !== undefined ? { ...found, sku } : found };
}

/**
 * Inspect the page now and after every client-side navigation, passing each snapshot to
 * `onPage`. Returns a dispose function; pass it to the content script context's onInvalidated.
 */
export function startPageWatcher(
  retailer: Retailer,
  onPage?: (snapshot: PageSnapshot) => void,
): () => void {
  const run = () => {
    const snapshot = inspectPage(location.href, document, retailer);
    if (DEBUG) console.debug('[foodish] page', snapshot);
    onPage?.(snapshot);
  };
  run();
  const watcher = watchNavigation({ onPageChange: run });
  return () => watcher.dispose();
}
