/**
 * Store screenshots (#82): `pnpm store:screenshots` builds Chrome, then captures 1280×800 PNGs
 * of each Foodish surface into store/screenshots/, plus the 440×280 promo tile into store/.
 *
 * Reuses the end-to-end setup (tests/e2e/fixtures.ts): the unpacked extension in Chromium, every
 * request answered locally. The pages are synthetic and unbranded (store/screenshots/pages),
 * served on the Coles hostname so the content scripts inject as they do on the live site, with
 * made-up products in a synthetic snapshot. Light scheme only. Not part of `pnpm e2e`.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { BrowserContext, Page, Route } from '@playwright/test';
import type { SnapshotRecord } from '../../src/contract';
import { expect, test } from '../../tests/e2e/fixtures';
import { waitForSync } from '../../tests/e2e/sync';
import { buildServer, gtin13, record, snapshotFile } from '../../tests/store/fixtures';

const HERE = import.meta.dirname;
const PAGES = path.join(HERE, 'pages');
const STORE = path.resolve(HERE, '..');
const SIZE = { width: 1280, height: 800 };
const VERSION = 42;

const URLS = {
  product: 'https://www.coles.com.au/product/choc-chip-muesli-bars-6-pack-185g-2000001',
  list: 'https://www.coles.com.au/search/products?q=breakfast',
  cart: 'https://www.coles.com.au/store-screenshots-trolley',
};

const per100 = (
  energyKj: number,
  proteinG: number,
  fatTotalG: number,
  fatSaturatedG: number,
  carbohydrateG: number,
  sugarsG: number,
  dietaryFibreG: number,
  sodiumMg: number,
) => ({
  basis: '100g' as const,
  per100: {
    energyKj,
    proteinG,
    fatTotalG,
    fatSaturatedG,
    carbohydrateG,
    sugarsG,
    dietaryFibreG,
    sodiumMg,
  },
  perServe: null,
});

/** A made-up Coles product in the synthetic snapshot. */
function product(
  sku: number,
  name: string,
  grams: number,
  ingredientsRaw: string,
  categoryPath: string[],
  nutrition: SnapshotRecord['nutrition'],
): SnapshotRecord {
  return record(sku - 2000000 + 200, {
    key: `coles:${sku}`,
    gtin: gtin13(sku - 2000000 + 20000),
    name,
    brand: 'Pantry Basics',
    packSize: { value: grams, unit: 'g' },
    ingredientsRaw,
    categoryPath,
    nutrition,
    hsr: null,
  });
}

// 2000008 (list) and 2000009 (cart) are deliberately missing: they show as unknown.
const RECORDS: SnapshotRecord[] = [
  product(
    2000001,
    'Choc Chip Muesli Bars 6 Pack 185 g',
    185,
    'Wholegrain Oats (38%), Glucose Syrup, Choc Chips (9%) (Sugar, Cocoa Butter, Cocoa Mass, Milk Solids, Emulsifier (Soy Lecithin), Flavour), Sugar, Rice Crisps (Rice Flour, Sugar, Salt), Vegetable Oil, Invert Sugar, Humectant (Glycerol), Emulsifier (471), Salt, Flavour, Antioxidant (307b).',
    ['Pantry', 'Breakfast', 'Muesli Bars'],
    per100(1810, 6.1, 15.2, 6, 63.4, 27.8, 5.2, 90),
  ),
  product(
    2000002,
    'Traditional Rolled Oats 750 g',
    750,
    'Wholegrain Rolled Oats.',
    ['Pantry', 'Breakfast', 'Oats'],
    per100(1560, 11.2, 8.4, 1.5, 56.1, 1, 10.1, 5),
  ),
  product(
    2000003,
    'Fruity Rings Cereal 300 g',
    300,
    'Cereal Flours (Wheat, Corn, Oat), Sugar, Vegetable Oil, Colours (102, 110, 129, 133), Natural Flavour, Salt, Vitamins (Niacin, Thiamin, Riboflavin), Iron.',
    ['Pantry', 'Breakfast', 'Cereal'],
    per100(1620, 6.5, 4.1, 1.2, 80.2, 35.1, 4.4, 410),
  ),
  product(
    2000004,
    'Natural Greek Yoghurt 1 kg',
    1000,
    'Milk, Milk Solids, Live Cultures.',
    ['Dairy, Eggs & Fridge', 'Yoghurt', 'Greek Yoghurt'],
    per100(420, 5.9, 5.6, 3.7, 6.2, 6.2, 0, 60),
  ),
  product(
    2000005,
    'Strawberry Yoghurt 4 Pack 500 g',
    500,
    'Milk, Sugar, Strawberries (6%), Milk Solids, Thickener (1442), Gelatine, Natural Flavour, Colour (120), Live Cultures.',
    ['Dairy, Eggs & Fridge', 'Yoghurt', 'Kids Yoghurt'],
    per100(410, 3.8, 2.9, 1.9, 14.1, 13.2, 0.2, 52),
  ),
  product(
    2000006,
    'Wholemeal Sandwich Bread 700 g',
    700,
    'Wholemeal Wheat Flour (60%), Water, Wheat Gluten, Yeast, Canola Oil, Iodised Salt, Emulsifiers (481, 471), Preservative (282), Vinegar, Vitamins (Thiamin, Folic Acid).',
    ['Bakery', 'Packaged Bread', 'Wholemeal'],
    per100(1010, 10.9, 2.8, 0.4, 37.3, 2.4, 7.1, 400),
  ),
  product(
    2000007,
    'Smooth Peanut Butter 375 g',
    375,
    'Peanuts (99%), Salt.',
    ['Pantry', 'Spreads', 'Peanut Butter'],
    per100(2560, 27.5, 50.4, 7.9, 9.8, 5.1, 8.3, 300),
  ),
];

async function serveSynthetic(context: BrowserContext) {
  const file = (name: string) => readFileSync(path.join(PAGES, name));
  // Routes added later take precedence over the fixture's, so these replace the e2e pages.
  await context.route(/^https:\/\/www\.coles\.com\.au\//, (route: Route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/_store-screenshots/site.css') {
      return route.fulfill({ contentType: 'text/css', body: file('site.css') });
    }
    const page = pathname.startsWith('/product/')
      ? 'product.html'
      : pathname.startsWith('/search/')
        ? 'list.html'
        : pathname === '/store-screenshots-trolley'
          ? 'cart.html'
          : null;
    if (!page) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: file(page) });
  });
  const server = await buildServer({
    snapshot: { version: VERSION, file: snapshotFile(VERSION, RECORDS) },
  });
  await context.route('https://data.foodish.fyi/**', (route) => {
    const body = server.files.get(route.request().url());
    if (!body) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ contentType: 'application/octet-stream', body: Buffer.from(body) });
  });
}

const shot = (page: Page, name: string) =>
  page.screenshot({ path: path.join(HERE, name), animations: 'disabled', caret: 'hide' });

test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ context, serviceWorker, extensionId }) => {
  await serveSynthetic(context);
  await waitForSync(context, serviceWorker, extensionId, {
    version: VERSION,
    records: RECORDS.length,
  });
});

async function lightPage(context: BrowserContext, size = SIZE) {
  const page = await context.newPage();
  await page.setViewportSize(size);
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  return page;
}

test('1 product panel', async ({ context }) => {
  const page = await lightPage(context);
  await page.goto(URLS.product);
  const panel = page.locator('foodish-panel section.panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('status')).toHaveText(/NOVA/);
  // Open the level-2 additive's card: its evidence and links are the point of the panel.
  await panel.locator('button.additive', { hasText: '471' }).click();
  await expect(panel.locator('.card')).toBeVisible();
  await page.mouse.move(0, 0);
  await shot(page, '1-product-panel.png');
});

test('2 list badges', async ({ context }) => {
  const page = await lightPage(context);
  await page.goto(URLS.list);
  await expect(page.locator('foodish-badge .badge')).toHaveCount(8);
  // Show one badge's text line, as on hover or keyboard focus.
  await page.locator('foodish-badge .badge').nth(2).focus();
  await expect(page.locator('foodish-badge .tip').nth(2)).toBeVisible();
  await shot(page, '2-list-badges.png');
});

test('3 cart summary', async ({ context }) => {
  const page = await lightPage(context);
  await page.goto(URLS.cart);
  await page.getByRole('button', { name: /View trolley/ }).click();
  const summary = page.locator('foodish-cart-summary section.cart');
  await expect(summary).toContainText('of this shop’s energy');
  await summary.getByRole('button', { name: 'Show details' }).click();
  await expect(summary.locator('.body')).toBeVisible();
  await page.mouse.move(0, 0);
  await shot(page, '3-cart-summary.png');
});

/** Lay `inner` (a PNG) over a 1280×800 frame: a plain browser toolbar above `background`. */
async function composite(
  context: BrowserContext,
  name: string,
  background: Buffer,
  inner: Buffer,
  innerStyle: string,
) {
  const icon = readFileSync(path.resolve(STORE, '../public/icon/32.png')).toString('base64');
  const page = await lightPage(context);
  await page.setContent(`<!doctype html><html><body style="margin:0;width:1280px;height:800px;
    overflow:hidden;position:relative;font-family:system-ui,sans-serif;background:#fff">
    <div style="height:44px;background:#e9ebee;border-bottom:1px solid #d0d4d9;display:flex;
      align-items:center;gap:12px;padding:0 12px;box-sizing:border-box">
      <div style="flex:1;height:30px;border-radius:15px;background:#fff"></div>
      <img src="data:image/png;base64,${icon}" width="20" height="20"
        style="padding:5px;border-radius:6px;background:#d3d8de" alt=""></div>
    <img src="data:image/png;base64,${background.toString('base64')}" alt=""
      style="display:block;width:1280px;height:756px">
    <img src="data:image/png;base64,${inner.toString('base64')}" alt=""
      style="position:absolute;${innerStyle};box-shadow:0 8px 28px rgba(0,0,0,.28);
      border:1px solid #c4c9cf;border-radius:8px">
    </body></html>`);
  await shot(page, name);
}

test('4 popup', async ({ context, extensionId }) => {
  // The popup at its largest Chrome size (up to 600 px tall), over the list page it was opened on.
  const page = await lightPage(context, { width: 400, height: 600 });
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(page.getByRole('button', { name: 'Sync now' })).toBeVisible();
  const popup = await page.screenshot({ animations: 'disabled', caret: 'hide' });

  const list = await lightPage(context, { width: 1280, height: 756 });
  await list.goto(URLS.list);
  await expect(list.locator('foodish-badge .badge')).toHaveCount(8);
  const background = await list.screenshot({ animations: 'disabled' });

  await composite(context, '4-popup.png', background, popup, 'top:46px;right:10px');
});

test('5 onboarding', async ({ context, extensionId }) => {
  // The welcome page opens in a tab at install. Scaled to 80% so the heading, the table of what
  // leaves the device and both choices fit in one 1280×800 frame.
  const page = await lightPage(context);
  await page.goto(`chrome-extension://${extensionId}/onboarding.html`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome to Foodish');
  await page.addStyleTag({ content: 'html { zoom: 0.8; }' });
  await shot(page, '5-onboarding.png');
});

test('promo tile', async ({ context }) => {
  const page = await lightPage(context, { width: 440, height: 280 });
  await page.goto(`file://${path.join(STORE, 'promo-tile.html')}`);
  await page.screenshot({ path: path.join(STORE, 'promo-tile-440x280.png') });
});
