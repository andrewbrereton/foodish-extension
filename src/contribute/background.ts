/** Background side of compare-and-contribute: the message handler and its storage. */
import { storage } from 'wxt/utils/storage';
import { type Db, getMeta, openFoodishDb } from '@/src/store/db';
import { findBySku } from '@/src/store/lookup';
import { ContributeRequest } from './messages';
import { createSender, type SenderDeps, type SenderState, type SentLog } from './sender';
import { getContributeEnabled } from './settings';
import { getContributorToken } from './token';

/** storage.local: `listingKey|hash` pairs sent on the current saltDay. */
export const SENT_STORAGE_KEY = 'local:foodish:contribute:sent';
/** storage.local: epoch ms until which a 429 paused sending. */
export const PAUSED_STORAGE_KEY = 'local:foodish:contribute:pausedUntil';
/** storage.local: epoch ms of the last sync requested because the saltDay was stale. */
export const SYNC_REQUESTED_STORAGE_KEY = 'local:foodish:contribute:syncRequestedAt';

const sentItem = storage.defineItem<SentLog | null>(SENT_STORAGE_KEY, { fallback: null });
const pausedItem = storage.defineItem<number | null>(PAUSED_STORAGE_KEY, { fallback: null });
const syncRequestedItem = storage.defineItem<number | null>(SYNC_REQUESTED_STORAGE_KEY, {
  fallback: null,
});

export const storageState: SenderState = {
  getSent: () => sentItem.getValue(),
  setSent: (log) => sentItem.setValue(log),
  getPausedUntil: () => pausedItem.getValue(),
  setPausedUntil: (ms) => (ms === null ? pausedItem.removeValue() : pausedItem.setValue(ms)),
  getSyncRequestedAt: () => syncRequestedItem.getValue(),
  setSyncRequestedAt: (ms) => syncRequestedItem.setValue(ms),
};

/**
 * Background: accept product offers from our content scripts and send what's needed. Pass
 * `requestSync` (the snapshot sync runner) so a stale manifest triggers a sync.
 */
export function setupContribution(overrides: Partial<SenderDeps> = {}) {
  let dbPromise: Promise<Db> | null = null;
  const getDb = () => {
    dbPromise ??= openFoodishDb().catch((e) => {
      dbPromise = null;
      throw e;
    });
    return dbPromise;
  };

  const sender = createSender({
    isEnabled: getContributeEnabled,
    getSalt: async () => (await getMeta(await getDb(), 'salt')) ?? null,
    findRecord: async (p) => findBySku(await getDb(), p.retailer, p.retailerSku),
    getToken: getContributorToken,
    state: storageState,
    fetch: (input, init) => fetch(input, init),
    ...overrides,
    extVersion: overrides.extVersion ?? browser.runtime.getManifest().version,
  });

  browser.runtime.onMessage.addListener((message: unknown, from) => {
    if (from.id !== browser.runtime.id) return;
    const parsed = ContributeRequest.safeParse(message);
    if (!parsed.success) return;
    void sender.offer(parsed.data.product, parsed.data.rulesVersion);
  });

  return sender;
}
