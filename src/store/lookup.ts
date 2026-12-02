/** Reads from the local snapshot. Background and extension pages only (see ./messages). */

import type { IDBPObjectStore } from 'idb';
import { listingKey, type Retailer, type SnapshotRecord } from '@/src/contract';
import { type Db, type FoodishDB, getMeta, LISTING_STORES, type ListingStore } from './db';

export interface SyncStatus {
  /** Snapshot version held locally, or null before the first successful sync. */
  snapshotVersion: number | null;
  /** ISO time of the last successful sync, or null if there has been none. */
  lastSyncAt: string | null;
  /** Number of listings held locally. */
  records: number;
  rulesVersion: string | null;
  /** Message of the most recent failed attempt today, or null if the last attempt worked. */
  lastError: string | null;
}

type ListingsReader = IDBPObjectStore<
  FoodishDB,
  ('meta' | ListingStore)[],
  ListingStore,
  'readonly'
>;

/**
 * A read-only transaction over the active listing store. It reads the meta.activeListings
 * pointer inside the same transaction, so a sync that flips the pointer meanwhile can't make
 * it read a half-written staging store or one that is being cleared.
 */
async function readListings<T>(db: Db, read: (store: ListingsReader) => Promise<T>): Promise<T> {
  const tx = db.transaction(['meta', ...LISTING_STORES], 'readonly');
  const active = ((await tx.objectStore('meta').get('activeListings')) ??
    'listings') as ListingStore;
  const result = await read(tx.objectStore(active));
  await tx.done;
  return result;
}

export function findBySku(db: Db, retailer: Retailer, sku: string): Promise<SnapshotRecord | null> {
  return readListings(db, async (store) => (await store.get(listingKey(retailer, sku))) ?? null);
}

/** Many listings of one retailer in one read transaction; null where missing, in order. */
export function findBySkus(
  db: Db,
  retailer: Retailer,
  skus: readonly string[],
): Promise<(SnapshotRecord | null)[]> {
  return readListings(db, (store) =>
    Promise.all(skus.map(async (sku) => (await store.get(listingKey(retailer, sku))) ?? null)),
  );
}

/** Every listing with this GTIN (one product can be listed by both retailers). */
export function findByGtin(db: Db, gtin: string): Promise<SnapshotRecord[]> {
  return readListings(db, (store) => store.index('gtin').getAll(gtin));
}

export async function readSyncStatus(db: Db): Promise<SyncStatus> {
  const [snapshotVersion, lastSyncAt, rules, attempts, records] = await Promise.all([
    getMeta(db, 'snapshotVersion'),
    getMeta(db, 'lastSyncAt'),
    getMeta(db, 'rules'),
    getMeta(db, 'attempts'),
    readListings(db, (store) => store.count()),
  ]);
  return {
    snapshotVersion: snapshotVersion ?? null,
    lastSyncAt: lastSyncAt ?? null,
    records,
    rulesVersion: rules?.version ?? null,
    lastError: attempts?.lastError ?? null,
  };
}
