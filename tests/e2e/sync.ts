/** Shared end-to-end helpers that more than one spec needs. */
import type { BrowserContext, Worker } from '@playwright/test';
import { SYNC_RETRY_ALARM } from '../../src/store/background';
import type { SyncStatus } from '../../src/store/lookup';
import { SYNC_STATUS_MESSAGE } from '../../src/store/messages';
import { expect, SNAPSHOT_RECORDS, SNAPSHOT_VERSION } from './fixtures';

// Code passed to evaluate() runs in the browser, where Chrome exposes the API as `chrome`.
declare const chrome: typeof browser;

/**
 * Wait until the background holds the stubbed snapshot. The first sync runs on install, which
 * can happen before the routes exist; it then fails (every host is unresolvable). So ask the
 * background for its status through the real message API, and fire the retry alarm whenever
 * the last attempt failed. `expected` defaults to the stub's snapshot; pass another when a
 * caller serves its own (the store screenshots do).
 */
export async function waitForSync(
  context: BrowserContext,
  serviceWorker: Worker,
  extensionId: string,
  expected = { version: SNAPSHOT_VERSION, records: SNAPSHOT_RECORDS.length },
) {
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
        if (reply.ok && reply.value.snapshotVersion === expected.version) return reply.value;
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
      snapshotVersion: expected.version,
      records: expected.records,
      rulesVersion: '2026-11-30',
      lastError: null,
    });
  await popup.close();
}
