/**
 * The local snapshot in IndexedDB (issue #15).
 *
 * - `listings`: one SnapshotRecord per listing, keyed by `retailer:sku` (the record's `key`),
 *   with an index on `gtin`. Records whose gtin is null are simply absent from the index.
 * - `meta`: small key-value facts about the local copy (see MetaValues).
 *
 * The extension's IndexedDB belongs to the extension origin, so only extension pages and the
 * background can open it. Content scripts go through the messaging API in ./messages.
 */
import { type DBSchema, type IDBPDatabase, openDB } from 'idb';
import type { ListingKey, Manifest, SnapshotRecord } from '@/src/contract';

export const DB_NAME = 'foodish';
export const DB_VERSION = 1;

/** Extract rules as downloaded from R2: verified against the manifest, parsed, not validated. */
export interface StoredRules {
  version: string;
  sha256: string;
  /** Parsed JSON. The extract-rules loader (#7) validates it before use. */
  json: unknown;
}

/** Retry bookkeeping for the background scheduler. */
export interface SyncAttempts {
  /** AEST calendar day (YYYY-MM-DD) the count belongs to. */
  day: string;
  count: number;
  lastError: string | null;
}

export interface MetaValues {
  /** Snapshot version the `listings` store currently holds. */
  snapshotVersion: number;
  /** ISO time of the last successful sync (including "already up to date"). */
  lastSyncAt: string;
  salt: Pick<Manifest, 'dailySalt' | 'saltDay'>;
  rules: StoredRules;
  attempts: SyncAttempts;
}
export type MetaKey = keyof MetaValues;

export interface FoodishDB extends DBSchema {
  listings: {
    key: ListingKey;
    value: SnapshotRecord;
    indexes: { gtin: string };
  };
  meta: {
    key: MetaKey;
    value: MetaValues[MetaKey];
  };
}

export type Db = IDBPDatabase<FoodishDB>;

export function openFoodishDb(name = DB_NAME): Promise<Db> {
  return openDB<FoodishDB>(name, DB_VERSION, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        const listings = db.createObjectStore('listings', { keyPath: 'key' });
        listings.createIndex('gtin', 'gtin', { unique: false });
        db.createObjectStore('meta');
      }
    },
  });
}

export async function getMeta<K extends MetaKey>(
  db: Db,
  key: K,
): Promise<MetaValues[K] | undefined> {
  return (await db.get('meta', key)) as MetaValues[K] | undefined;
}

export async function setMeta<K extends MetaKey>(
  db: Db,
  key: K,
  value: MetaValues[K],
): Promise<void> {
  await db.put('meta', value, key);
}
