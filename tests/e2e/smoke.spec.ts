/**
 * Smoke tests for the unpacked extension (issue #24). They run against synthetic pages and a
 * stubbed data host (see ./fixtures.ts); nothing reaches the live sites.
 */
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

test('sync downloads the stubbed snapshot', async ({
  context,
  serviceWorker,
  extensionId,
  stub,
}) => {
  // The first sync runs on install, which can happen before the routes exist; it then fails
  // (every host is unresolvable). Ask the background for its status through the real message
  // API, and fire the retry alarm whenever the last attempt failed.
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

  expect(stub.requests).toContain(MANIFEST_URL);
  expect(stub.requests).toContain(`https://data.foodish.fyi/snapshot-${SNAPSHOT_VERSION}.json`);
});

// Placeholders for UI that doesn't exist yet. Fill these in as the features land.
test.fixme('product panel renders on a Coles product page', async () => {});
test.fixme('product panel renders on a Woolworths product page', async () => {});
test.fixme('tile badges render on a Coles list page', async () => {});
test.fixme('tile badges render on a Woolworths list page', async () => {});
test.fixme('cart summary renders on the Coles cart', async () => {});
test.fixme('cart summary renders on the Woolworths cart', async () => {});
