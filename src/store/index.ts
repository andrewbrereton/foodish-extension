/**
 * Local snapshot store (issue #15).
 *
 * Content scripts: lookupBySku, lookupByGtin and getSyncStatus (messages to the background).
 * Background: setupSnapshotSync. Extension pages and the background may also read the
 * database directly through db.ts and lookup.ts.
 */
export { type Db, getMeta, openFoodishDb, type StoredRules } from './db';
export type { SyncStatus } from './lookup';
export {
  getSyncStatus,
  lookupByGtin,
  lookupBySku,
  lookupBySkus,
  MAX_BATCH_SKUS,
  StoreUnavailableError,
  type SyncOutcome,
  syncNow,
} from './messages';
