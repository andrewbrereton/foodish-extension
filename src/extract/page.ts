/**
 * Page detection: which retailer, which kind of page, and the retailer SKU from the URL.
 *
 * The URL patterns live here rather than in data/extract-rules.json. They are site routes,
 * not DOM selectors or data paths; the rules format has no slot for them (its retailer
 * objects are strict, so adding one would make every older build reject a remote rules file
 * that used it); and a remotely supplied regular expression could be written to hang the
 * content script. See the PR for #6.
 */
import type { Retailer } from '@/src/contract';
import { retailerFromHost } from '@/src/retailer';
import { findJsonLdProduct } from './rules';
import type { PageType } from './rules-schema';

export type DetectedPageType = PageType | 'other';

export interface PageInfo {
  retailer: Retailer;
  pageType: DetectedPageType;
  /** Retailer SKU from the URL (product pages only). A fallback for the JSON-LD sku. */
  sku?: string;
}

interface Route {
  pageType: PageType;
  /** Matched against the pathname, case-insensitively. Group 1, if any, is the SKU. */
  pattern: RegExp;
}

const ROUTES: Record<Retailer, Route[]> = {
  coles: [
    // /product/example-muesli-bar-6x30g-1234567
    { pageType: 'product', pattern: /^\/product\/(?:[^/]*-)?(\d+)\/?$/i },
    { pageType: 'list', pattern: /^\/(?:search|browse|on-special)(?:[/-]|$)/i },
    { pageType: 'cart', pattern: /^\/(?:trolley|checkout)(?:\/|$)/i },
  ],
  woolworths: [
    // /shop/productdetails/123456/example-apple-juice-2l
    { pageType: 'product', pattern: /^\/shop\/productdetails\/(\d+)(?:\/|$)/i },
    { pageType: 'list', pattern: /^\/shop\/(?:search|browse|specials)(?:[/-]|$)/i },
    { pageType: 'cart', pattern: /^\/shop\/(?:cart|checkout)(?:\/|$)/i },
  ],
};

/**
 * Detect the page from its URL. If the URL is not a known route but the document holds a
 * schema.org Product, the page is treated as a product page (with no URL SKU). Returns null
 * for hosts that are neither Coles nor Woolworths, or a URL that doesn't parse.
 */
export function detectPage(url: string | URL, doc?: ParentNode): PageInfo | null {
  let parsed: URL;
  try {
    parsed = typeof url === 'string' ? new URL(url) : url;
  } catch {
    return null;
  }
  const retailer = retailerFromHost(parsed.hostname);
  if (!retailer) return null;

  for (const route of ROUTES[retailer]) {
    const m = route.pattern.exec(parsed.pathname);
    if (!m) continue;
    const info: PageInfo = { retailer, pageType: route.pageType };
    if (m[1] !== undefined) info.sku = m[1];
    return info;
  }
  if (doc && findJsonLdProduct(doc)) return { retailer, pageType: 'product' };
  return { retailer, pageType: 'other' };
}
