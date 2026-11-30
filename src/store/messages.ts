/**
 * Content-script API for the local snapshot. Content scripts can't open the extension's
 * IndexedDB (they run in the retailer's origin), so they ask the background.
 */
import { z } from 'zod';
import { Retailer, type SnapshotRecord } from '@/src/contract';
import type { SyncStatus } from './lookup';

export const LOOKUP_SKU_MESSAGE = 'foodish/store/lookup-sku';
export const LOOKUP_GTIN_MESSAGE = 'foodish/store/lookup-gtin';
export const SYNC_STATUS_MESSAGE = 'foodish/store/sync-status';
export const SYNC_NOW_MESSAGE = 'foodish/store/sync-now';

/**
 * What a "Sync now" attempt did: synced; failed (the status has the error); or skipped,
 * because today's attempt budget (MAX_ATTEMPTS_PER_DAY) is used up.
 */
export type SyncOutcome = 'synced' | 'failed' | 'skipped';

export const StoreRequest = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal(LOOKUP_SKU_MESSAGE),
    retailer: Retailer,
    sku: z.string().regex(/^[^\s:]{1,64}$/),
  }),
  z.strictObject({ type: z.literal(LOOKUP_GTIN_MESSAGE), gtin: z.string().regex(/^\d{8,14}$/) }),
  z.strictObject({ type: z.literal(SYNC_STATUS_MESSAGE) }),
  z.strictObject({ type: z.literal(SYNC_NOW_MESSAGE) }),
]);
export type StoreRequest = z.infer<typeof StoreRequest>;

/** What the background answers for each request type. */
export interface StoreResponses {
  [LOOKUP_SKU_MESSAGE]: SnapshotRecord | null;
  [LOOKUP_GTIN_MESSAGE]: SnapshotRecord[];
  [SYNC_STATUS_MESSAGE]: SyncStatus;
  [SYNC_NOW_MESSAGE]: { outcome: SyncOutcome; status: SyncStatus };
}

/** Wire envelope, so a background error reaches the caller as an error, not as "not found". */
export type StoreReply<T> = { ok: true; value: T } | { ok: false; error: string };

export class StoreUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StoreUnavailableError';
  }
}

async function send<R extends StoreRequest>(request: R): Promise<StoreResponses[R['type']]> {
  let reply: StoreReply<StoreResponses[R['type']]> | undefined;
  try {
    reply = await browser.runtime.sendMessage(request);
  } catch (e) {
    throw new StoreUnavailableError((e as Error).message);
  }
  if (!reply) throw new StoreUnavailableError('no reply from the background');
  if (!reply.ok) throw new StoreUnavailableError(reply.error);
  return reply.value;
}

/**
 * The local record for a listing, or null if the snapshot doesn't have it.
 * Throws StoreUnavailableError if the background can't answer (treat as unknown).
 */
export function lookupBySku(retailer: Retailer, sku: string): Promise<SnapshotRecord | null> {
  return send({ type: LOOKUP_SKU_MESSAGE, retailer, sku });
}

/** Every local listing with this GTIN. Throws StoreUnavailableError like lookupBySku. */
export function lookupByGtin(gtin: string): Promise<SnapshotRecord[]> {
  return send({ type: LOOKUP_GTIN_MESSAGE, gtin });
}

export function getSyncStatus(): Promise<SyncStatus> {
  return send({ type: SYNC_STATUS_MESSAGE });
}

/** Extension pages: sync now (within the daily budget) and return the outcome and new status. */
export function syncNow(): Promise<StoreResponses[typeof SYNC_NOW_MESSAGE]> {
  return send({ type: SYNC_NOW_MESSAGE });
}
