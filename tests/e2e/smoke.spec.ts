/**
 * Smoke tests for the unpacked extension (issue #24). They run against synthetic pages and a
 * stubbed data host (see ./fixtures.ts); nothing reaches the live sites.
 */
import type { BrowserContext, Page, Worker } from '@playwright/test';
import { SYNC_RETRY_ALARM } from '../../src/store/background';
import type { SyncStatus } from '../../src/store/lookup';
import { SYNC_STATUS_MESSAGE } from '../../src/store/messages';
import { MANIFEST_URL } from '../../src/store/sync';
import { expect, PAGES, SNAPSHOT_RECORDS, SNAPSHOT_VERSION, test } from './fixtures';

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

/**
 * Wait until the background holds the stubbed snapshot. The first sync runs on install, which
 * can happen before the routes exist; it then fails (every host is unresolvable). So ask the
 * background for its status through the real message API, and fire the retry alarm whenever
 * the last attempt failed.
 */
async function waitForSync(context: BrowserContext, serviceWorker: Worker, extensionId: string) {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  const status = () =>
    popup.evaluate(async (type) => {
      const reply = await chrome.runtime.sendMessage({ type });
      return reply as { ok: true; value: SyncStatus } | { ok: false; error: string };
    }, SYNC_STATUS_MESSAGE);

  await expect
    .poll(
      async () => {
        const reply = await status();
        if (reply.ok && reply.value.snapshotVersion === SNAPSHOT_VERSION) return reply.value;
        if (reply.ok && reply.value.lastError !== null) {
          await serviceWorker.evaluate(
            (name) => chrome.alarms.create(name, { when: Date.now() }),
            SYNC_RETRY_ALARM,
          );
        }
        return null;
      },
      { timeout: 20_000, intervals: [250, 500, 1000] },
    )
    .toMatchObject({
      snapshotVersion: SNAPSHOT_VERSION,
      records: SNAPSHOT_RECORDS.length,
      rulesVersion: '2026-11-30',
      lastError: null,
    });
  await popup.close();
}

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

  // No badge anchor in the bundled rules: the badge is the tile's first child (top-right).
  expect(
    await page.evaluate(
      (sel) => [...document.querySelectorAll(sel)].map((t) => t.firstElementChild?.localName),
      tile,
    ),
  ).toEqual(['foodish-badge', 'foodish-badge']);

  // Keyboard: the badge is focusable and focus shows its one line.
  await known.focus();
  await expect(known).toBeFocused();
  await expect(known.locator('.tip')).toBeVisible();
  await expect(known.locator('.tip')).toHaveText('NOVA 4 · No flagged additives');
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
      (h) => h.isConnected && h.parentElement?.getAttribute('data-foodish-sku') === '100002',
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
});

// Placeholders for UI that doesn't exist yet. Fill these in as the features land.
test.fixme('product panel renders on a Woolworths product page', async () => {});
test.fixme('cart summary renders on the Coles cart', async () => {});
test.fixme('cart summary renders on the Woolworths cart', async () => {});
