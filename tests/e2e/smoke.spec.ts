/**
 * Smoke tests for the unpacked extension (issue #24). They run against synthetic pages and a
 * stubbed data host (see ./fixtures.ts); nothing reaches the live sites.
 */
import type { Page } from '@playwright/test';
import { MANIFEST_URL } from '../../src/store/sync';
import { expect, PAGES, SNAPSHOT_VERSION, test } from './fixtures';
import { waitForSync } from './sync';

// Code passed to evaluate() runs in the browser, where Chrome exposes the API as `chrome`.
declare const chrome: typeof browser;

test('the background service worker starts', async ({ serviceWorker, extensionId }) => {
  expect(serviceWorker.url()).toBe(`chrome-extension://${extensionId}/background.js`);
  const name = await serviceWorker.evaluate(() => chrome.runtime.getManifest().name);
  expect(name).toBe('Foodish');
});

test('the content script injects on a Coles product page', async ({ page }) => {
  await page.goto(PAGES.colesProduct);
  await expect(page.locator('h1')).toHaveText('Example Muesli Bar 6 Pack');
  await expect(page.locator('html')).toHaveAttribute('data-foodish', 'ready');
});

test('the content script injects on a Woolworths product page', async ({ page }) => {
  await page.goto(PAGES.woolworthsProduct);
  await expect(page.locator('h1')).toHaveText('Example Wholemeal Crackers 250g');
  await expect(page.locator('html')).toHaveAttribute('data-foodish', 'ready');
});

test('sync downloads the stubbed snapshot', async ({
  context,
  serviceWorker,
  extensionId,
  stub,
}) => {
  await waitForSync(context, serviceWorker, extensionId);
  expect(stub.requests).toContain(MANIFEST_URL);
  expect(stub.requests).toContain(`https://data.foodish.fyi/snapshot-${SNAPSHOT_VERSION}.json`);
});

test('product panel renders on a Coles product page', async ({ page }) => {
  await page.goto(PAGES.colesProduct);
  // Playwright locators pierce the panel's open shadow root.
  const panel = page.locator('foodish-panel section.panel');
  await expect(panel).toBeVisible();
  // The bundled rules anchor the panel right after the product heading.
  expect(
    await page.evaluate(() => document.querySelector('h1')?.nextElementSibling?.localName),
  ).toBe('foodish-panel');

  const toggle = panel.locator('button.toggle');
  await expect(toggle).toContainText('Ultra-processed (NOVA 4)');
  // The chip gives the colour's reason; the NOVA group is already in the words before it.
  await expect(panel.locator('.chip')).toHaveText('No flagged additives');
  // Every additive on this page has an evidence entry.
  await expect(panel.locator('.unassessed')).toHaveCount(0);
  await expect(panel.locator('.status')).toHaveText(
    /^(Not yet in Foodish|Unconfirmed|Confirmed .+|Foodish data unavailable)$/,
  );
  await expect(panel.locator('.ingredients')).toContainText('Oats 45%');
  await expect(panel.locator('.footer')).toHaveText('Always check the pack. Products change.');

  // Keyboard: Enter collapses and expands, Esc closes an additive card.
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(panel.locator('.body')).toBeHidden();
  await page.keyboard.press('Space');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');

  const additive = panel.locator('button.additive').first();
  await additive.focus();
  await page.keyboard.press('Enter');
  await expect(panel.locator('.card')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel.locator('.card')).toHaveCount(0);
  await expect(additive).toBeFocused();
});

test('product panel is replaced, not duplicated, on SPA navigation', async ({ page }) => {
  await page.goto(PAGES.colesProduct);
  const panels = page.locator('foodish-panel');
  await expect(panels).toHaveCount(1);
  const product = new URL(PAGES.colesProduct).pathname;
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => history.pushState({}, '', '/browse/pantry'));
    await expect(panels).toHaveCount(0);
    await page.evaluate((p) => history.pushState({}, '', p), product);
    await expect(panels).toHaveCount(1);
  }
  await page.goBack();
  await expect(panels).toHaveCount(0);
  await page.goForward();
  await expect(panels).toHaveCount(1);
  await expect(page.locator('foodish-panel section.panel')).toBeVisible();
});

/** Gap between the first anchor's edges and its badge, in CSS pixels. */
const cornerOffsets = (page: Page, anchor: string) =>
  page.evaluate((sel) => {
    const box = document.querySelector(sel)?.getBoundingClientRect();
    const badge = document
      .querySelector(`${sel} > foodish-badge`)
      ?.shadowRoot?.querySelector('.badge')
      ?.getBoundingClientRect();
    if (!box || !badge) return null;
    const right = Math.round(box.right - badge.right);
    return badge.top - box.top < box.height / 2
      ? { top: Math.round(badge.top - box.top), right }
      : { bottom: Math.round(box.bottom - badge.bottom), right };
  }, anchor);

const tileBadge = (page: Page, tile: string, sku: string) =>
  page.locator(`${tile}[data-foodish-sku="${sku}"] foodish-badge .badge`);

test('tile badges render on a Coles list page', async ({
  page,
  context,
  serviceWorker,
  extensionId,
}) => {
  await waitForSync(context, serviceWorker, extensionId);
  await page.goto(PAGES.colesList);
  const tile = 'section[data-testid="product-tile"]';

  // coles:100002 is in the stubbed snapshot (NOVA 4 crackers); 9999991 is not.
  const known = tileBadge(page, tile, '100002');
  await expect(known).toHaveAttribute('data-state', 'amber');
  await expect(known).toHaveAttribute(
    'aria-label',
    'Foodish, amber: NOVA 4 · No flagged additives',
  );
  const missing = tileBadge(page, tile, '9999991');
  await expect(missing).toHaveAttribute('data-state', 'missing');
  await expect(missing).toHaveAttribute('aria-label', 'Foodish, not rated: Not yet in Foodish');

  // The bundled badgeAnchor pins the badge to the image wrapper's top-right corner.
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll('[class*="ProductTileImageWrapper"]')].map((w) => {
        const host = w.firstElementChild as HTMLElement | null;
        return `${host?.localName} ${host?.dataset.placement} ${host?.hasAttribute('data-flow')}`;
      }),
    ),
  ).toEqual(['foodish-badge top-right false', 'foodish-badge top-right false']);
  expect(await cornerOffsets(page, '[class*="ProductTileImageWrapper"]')).toEqual({
    top: 6,
    right: 6,
  });

  // Keyboard: the badge is focusable and focus shows its one line.
  await known.focus();
  await expect(known).toBeFocused();
  await expect(known.locator('.tip')).toBeVisible();
  await expect(known.locator('.tip')).toHaveText('NOVA 4 · No flagged additives');
  // The line is in the top layer, so a clipping image wrapper can't hide it.
  await expect(known.locator('.tip')).toHaveAttribute('popover', 'manual');
  expect(await known.locator('.tip').evaluate((t) => t.matches(':popover-open'))).toBe(true);
  await expect(known.locator('.tip')).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(known.locator('.tip')).toBeHidden();

  // Infinite scroll: a tile added later gets a badge; the first ones are left alone.
  const firstHost = await known.evaluateHandle((b) => (b.getRootNode() as ShadowRoot).host);
  await page.evaluate(() => {
    const grid = document.querySelector('.product-grid');
    const copy = grid?.lastElementChild?.cloneNode(true) as HTMLElement;
    copy.removeAttribute('data-foodish-sku');
    copy.querySelector('foodish-badge')?.remove();
    for (const a of copy.querySelectorAll('a')) a.href = '/product/synthetic-oat-crackers-9999992';
    grid?.append(copy);
  });
  await expect(tileBadge(page, tile, '9999992')).toHaveAttribute('data-state', 'missing');
  await expect(page.locator('foodish-badge')).toHaveCount(3);
  expect(
    await firstHost.evaluate(
      (h) =>
        h.isConnected &&
        h.closest('[data-foodish-sku]')?.getAttribute('data-foodish-sku') === '100002',
    ),
  ).toBe(true);

  // SPA navigation to a product page removes the badges.
  await page.evaluate(() => history.pushState({}, '', '/product/example-muesli-bar-1234567'));
  await expect(page.locator('foodish-badge')).toHaveCount(0);
});

test('tile badges render on a Woolworths list page', async ({
  page,
  context,
  serviceWorker,
  extensionId,
}) => {
  await waitForSync(context, serviceWorker, extensionId);
  await page.goto(PAGES.woolworthsList);
  // Tiles are rendered client-side after load, as on the live site.
  const tile = '[class*="product-tile_component_product-tile__"]';
  await expect(tileBadge(page, tile, '100003')).toHaveAttribute('data-state', 'amber');
  await expect(tileBadge(page, tile, '9999993')).toHaveAttribute('data-state', 'missing');
  await expect(page.locator('foodish-badge')).toHaveCount(2);
  // Pinned to the image container's bottom-right (its top-right holds the site's list button),
  // and inside the flex-column tile rather than collapsed outside it.
  expect(await cornerOffsets(page, '[class*="product-tile_component_image-container"]')).toEqual({
    bottom: 6,
    right: 6,
  });
});

// Placeholders for UI that doesn't exist yet. Fill these in as the features land.
test.fixme('product panel renders on a Woolworths product page', async () => {});

test('cart summary renders in the Coles trolley drawer', async ({
  page,
  context,
  serviceWorker,
  extensionId,
  stub,
}) => {
  await waitForSync(context, serviceWorker, extensionId);
  const requestsBefore = stub.requests.length;
  await page.goto(PAGES.colesWithTrolley);
  await expect(page.locator('html')).toHaveAttribute('data-foodish', 'ready');
  await expect(page.locator('foodish-cart-summary')).toHaveCount(0);

  // Open the drawer: the summary docks at the top of the drawer body.
  await page.getByRole('button', { name: /View trolley/ }).click();
  const summary = page.locator('foodish-cart-summary');
  await expect(summary).toHaveCount(1);
  expect(await summary.evaluate((h) => h.parentElement?.getAttribute('data-testid'))).toBe(
    'drawer-body-trolley-drawer',
  );

  // 100002: 2 × 250 g × 1950 kJ = 9750 kJ (NOVA 4); 100004: 500 g × 1500 kJ = 7500 kJ (NOVA 1);
  // 9999991 is not in the snapshot. 9750 ÷ 17 250 = 57%.
  const region = page.getByRole('region', { name: 'Foodish trolley summary' });
  await expect(region).toContainText(
    '57% of this shop’s energy comes from ultra-processed food (NOVA 4).',
  );
  await expect(region).toContainText('Based on 2 of 3 items with known data.');

  // Details open from the keyboard.
  const toggle = region.getByRole('button', { name: 'Show details' });
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(region.getByRole('button', { name: 'Hide details' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(region.locator('.drivers')).toContainText('Synthetic Wholemeal Crackers | 250g');
  await expect(region.locator('.unknown')).toContainText('Synthetic Rice Crackers | 100g');
  await expect(region.locator('.unknown')).toContainText('not yet in Foodish');

  // Change a quantity: 1 × 250 g → 4875 ÷ 12 375 = 39%.
  await page.locator('select[name="100002-quantity-utils"]').selectOption('1');
  await expect(region).toContainText('39% of this shop’s energy');

  // Close the drawer: the summary goes with it.
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(summary).toHaveCount(0);

  // Computed locally: nothing went to Foodish's hosts (or anywhere) while the cart was read.
  expect(stub.requests.slice(requestsBefore)).toEqual([]);
  expect(stub.blocked.filter((u) => /100002|100004|9999991/.test(u))).toEqual([]);
});

test('cart summary renders in the Woolworths side cart', async ({
  page,
  context,
  serviceWorker,
  extensionId,
  stub,
}) => {
  await waitForSync(context, serviceWorker, extensionId);
  const requestsBefore = stub.requests.length;
  await page.goto(PAGES.woolworthsWithCart);
  await expect(page.locator('html')).toHaveAttribute('data-foodish', 'ready');
  await expect(page.locator('foodish-cart-summary')).toHaveCount(0);

  // Open the side cart: the summary docks above the product list, inside the drawer dialog.
  await page.getByRole('button', { name: 'View cart' }).click();
  const summary = page.locator('foodish-cart-summary');
  await expect(summary).toHaveCount(1);
  expect(await summary.evaluate((h) => h.nextElementSibling?.tagName.toLowerCase())).toBe(
    'wow-cart-products',
  );
  expect(await summary.evaluate((h) => h.closest('[role="dialog"]') !== null)).toBe(true);

  // 100003: 2 × 250 g × 1950 kJ = 9750 kJ (NOVA 4); 100005: 500 g × 1500 kJ = 7500 kJ (NOVA 1);
  // 9999993 is not in the snapshot. 9750 ÷ 17 250 = 57%.
  const region = page.getByRole('region', { name: 'Foodish trolley summary' });
  await expect(region).toContainText(
    '57% of this shop’s energy comes from ultra-processed food (NOVA 4).',
  );
  await expect(region).toContainText('Based on 2 of 3 items with known data.');

  // Change a quantity the way the site does (the input's value property and the line price
  // change): 1 × 250 g → 4875 ÷ 12 375 = 39%.
  await page.getByRole('button', { name: 'Decrease Synthetic Wholemeal Crackers 250g' }).click();
  await expect(region).toContainText('39% of this shop’s energy');

  // Close the drawer: the summary goes with it.
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(summary).toHaveCount(0);

  // Computed locally: nothing went to Foodish's hosts (or anywhere) while the cart was read.
  expect(stub.requests.slice(requestsBefore)).toEqual([]);
  expect(stub.blocked.filter((u) => /100003|100005|9999993/.test(u))).toEqual([]);
});
