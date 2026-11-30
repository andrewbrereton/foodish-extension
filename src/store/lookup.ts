/** Reads from the local snapshot. Background and extension pages only (see ./messages). */
import { listingKey, type Retailer, type SnapshotRecord } from '@/src/contract';
import { type Db, getMeta } from './db';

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

export async function findBySku(
  db: Db,
  retailer: Retailer,
  sku: string,
): Promise<SnapshotRecord | null> {
  return (await db.get('listings', listingKey(retailer, sku))) ?? null;
}

/** Many listings of one retailer in one read transaction; null where missing, in order. */
export async function findBySkus(
  db: Db,
  retailer: Retailer,
  skus: readonly string[],
): Promise<(SnapshotRecord | null)[]> {
  const tx = db.transaction('listings', 'readonly');
  const records = await Promise.all(
    skus.map(async (sku) => (await tx.store.get(listingKey(retailer, sku))) ?? null),
  );
  await tx.done;
  return records;
}

/** Every listing with this GTIN (one product can be listed by both retailers). */
export function findByGtin(db: Db, gtin: string): Promise<SnapshotRecord[]> {
  return db.getAllFromIndex('listings', 'gtin', gtin);
}

export async function readSyncStatus(db: Db): Promise<SyncStatus> {
  const [snapshotVersion, lastSyncAt, rules, attempts, records] = await Promise.all([
    getMeta(db, 'snapshotVersion'),
    getMeta(db, 'lastSyncAt'),
    getMeta(db, 'rules'),
    getMeta(db, 'attempts'),
    db.count('listings'),
  ]);
  return {
    snapshotVersion: snapshotVersion ?? null,
    lastSyncAt: lastSyncAt ?? null,
    records,
    rulesVersion: rules?.version ?? null,
    lastError: attempts?.lastError ?? null,
  };
}
