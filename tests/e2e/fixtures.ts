/**
 * Playwright fixtures: a fresh Chromium profile with the unpacked extension loaded, and route
 * handlers that answer every request locally.
 *
 * - Retailer hosts (*.coles.com.au, *.woolworths.com.au) are served synthetic pages from
 *   tests/e2e/pages. The URL in the address bar is the real host, so the extension's content
 *   scripts match and inject exactly as they would on the live site.
 * - data.foodish.fyi serves a synthetic manifest, snapshot and extract rules built with the
 *   same helpers as the store unit tests. api.foodish.fyi answers 204.
 * - Anything else is aborted. As a second line of defence, --host-resolver-rules makes every
 *   hostname unresolvable, so a request that slips past the routes fails instead of reaching
 *   the network.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  type BrowserContext,
  test as base,
  chromium,
  type Route,
  type Worker,
} from '@playwright/test';
import { buildServer, record, snapshotFile } from '../store/fixtures';

export const EXTENSION_PATH = path.resolve(import.meta.dirname, '../../.output/chrome-mv3');
export const PAGES_DIR = path.resolve(import.meta.dirname, 'pages');

/** Synthetic pages, by retailer host and path prefix. */
export const PAGES = {
  colesProduct: 'https://www.coles.com.au/product/example-muesli-bar-6-pack-1234567',
  woolworthsProduct:
    'https://www.woolworths.com.au/shop/productdetails/7654321/example-wholemeal-crackers-250g',
  colesList: 'https://www.coles.com.au/search/products?q=crackers',
  woolworthsList: 'https://www.woolworths.com.au/shop/search/products?searchTerm=crackers',
  /** Any Coles page: the trolley is a drawer, not a route. */
  colesWithTrolley: 'https://www.coles.com.au/synthetic-trolley-page',
  /** Any Woolworths page: the cart is a side drawer (/shop/cart redirects to /). */
  woolworthsWithCart: 'https://www.woolworths.com.au/synthetic-cart-page',
} as const;

const PAGE_ROUTES: { host: string; prefix: string; file: string }[] = [
  { host: 'www.coles.com.au', prefix: '/product/', file: 'coles-product.html' },
  { host: 'www.coles.com.au', prefix: '/search/', file: 'coles-list.html' },
  { host: 'www.coles.com.au', prefix: '/synthetic-trolley-page', file: 'coles-cart.html' },
  {
    host: 'www.woolworths.com.au',
    prefix: '/shop/productdetails/',
    file: 'woolworths-product.html',
  },
  { host: 'www.woolworths.com.au', prefix: '/shop/search/', file: 'woolworths-list.html' },
  { host: 'www.woolworths.com.au', prefix: '/synthetic-cart-page', file: 'woolworths-cart.html' },
];

/** Version of the synthetic snapshot served by the data.foodish.fyi stub. */
export const SNAPSHOT_VERSION = 7;
export const SNAPSHOT_RECORDS = [
  record(2),
  record(3),
  // A NOVA 1 Coles product for the cart summary (fresh produce, one ingredient).
  record(4, {
    name: 'Synthetic Baby Spinach 500 g',
    packSize: { value: 500, unit: 'g' },
    ingredientsRaw: 'Spinach.',
    categoryPath: ['Fruit & Vegetables', 'Vegetables', 'Salad'],
    nutrition: {
      basis: '100g',
      per100: {
        energyKj: 1500,
        proteinG: 2.9,
        fatTotalG: 0.4,
        fatSaturatedG: 0.1,
        carbohydrateG: 3.6,
        sugarsG: 0.4,
        dietaryFibreG: 2.2,
        sodiumMg: 79,
      },
      perServe: null,
    },
  }),
  // A NOVA 1 Woolworths product for the cart summary (one ingredient).
  record(5, {
    name: 'Synthetic Rolled Oats 500 g',
    packSize: { value: 500, unit: 'g' },
    ingredientsRaw: 'Wholegrain Rolled Oats.',
    categoryPath: ['Pantry', 'Breakfast', 'Oats'],
    nutrition: {
      basis: '100g',
      per100: {
        energyKj: 1500,
        proteinG: 11,
        fatTotalG: 8.5,
        fatSaturatedG: 1.5,
        carbohydrateG: 56,
        sugarsG: 1,
        dietaryFibreG: 10,
        sodiumMg: 5,
      },
      perServe: null,
    },
  }),
];

export interface FoodishStub {
  /** Every URL requested from data.foodish.fyi or api.foodish.fyi, in order. */
  requests: string[];
  /** Requests that matched no route and were aborted. */
  blocked: string[];
}

async function serveRetailerPage(route: Route) {
  const url = new URL(route.request().url());
  const page = PAGE_ROUTES.find(
    (p) => p.host === url.hostname && url.pathname.startsWith(p.prefix),
  );
  if (!page) return route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' });
  return route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: readFileSync(path.join(PAGES_DIR, page.file)),
  });
}

async function installRoutes(context: BrowserContext): Promise<FoodishStub> {
  const stub: FoodishStub = { requests: [], blocked: [] };
  const server = await buildServer({
    snapshot: { version: SNAPSHOT_VERSION, file: snapshotFile(SNAPSHOT_VERSION, SNAPSHOT_RECORDS) },
  });

  // Routes registered later take precedence, so the catch-all goes first.
  await context.route(
    (url) => url.protocol === 'http:' || url.protocol === 'https:',
    (route) => {
      stub.blocked.push(route.request().url());
      return route.abort('blockedbyclient');
    },
  );
  await context.route(/^https:\/\/([a-z0-9-]+\.)*(coles|woolworths)\.com\.au\//, serveRetailerPage);
  await context.route('https://data.foodish.fyi/**', (route) => {
    const url = route.request().url();
    stub.requests.push(url);
    const body = server.files.get(url);
    if (!body) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({
      status: 200,
      contentType: 'application/octet-stream',
      body: Buffer.from(body),
    });
  });
  await context.route('https://api.foodish.fyi/**', (route) => {
    stub.requests.push(route.request().url());
    return route.fulfill({ status: 204 });
  });
  return stub;
}

/**
 * Write a profile whose Preferences set the browser's default font size (Settings > Appearance
 * > Font size), so tests can check that Foodish respects it. Chromium's default is 16.
 */
function profileWithFontSize(px: number): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'foodish-e2e-'));
  mkdirSync(path.join(dir, 'Default'));
  writeFileSync(
    path.join(dir, 'Default', 'Preferences'),
    JSON.stringify({ webkit: { webprefs: { default_font_size: px } } }),
  );
  return dir;
}

export const test = base.extend<{
  /** The browser's default font size in px, as a user would set it. Unset: Chromium's 16. */
  defaultFontSize: number | undefined;
  context: BrowserContext;
  stub: FoodishStub;
  serviceWorker: Worker;
  extensionId: string;
}>({
  defaultFontSize: [undefined, { option: true }],
  context: async ({ defaultFontSize }, use) => {
    const profile = defaultFontSize ? profileWithFontSize(defaultFontSize) : '';
    const context = await chromium.launchPersistentContext(profile, {
      // The full Chromium build in new headless mode; the headless shell can't load extensions.
      channel: 'chromium',
      args: [
        `--disable-extensions-except=${EXTENSION_PATH}`,
        `--load-extension=${EXTENSION_PATH}`,
        '--host-resolver-rules=MAP * ~NOTFOUND',
      ],
    });
    await use(context);
    await context.close();
    if (profile) rmSync(profile, { recursive: true, force: true });
  },
  // auto: every test gets the routes, whether or not it reads the stub.
  stub: [
    async ({ context }, use) => {
      await use(await installRoutes(context));
    },
    { auto: true },
  ],
  serviceWorker: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await use(worker);
  },
  extensionId: async ({ serviceWorker }, use) => {
    await use(new URL(serviceWorker.url()).host);
  },
});

export const expect = test.expect;
