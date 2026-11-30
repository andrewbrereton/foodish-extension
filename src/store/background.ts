/**
 * Background side of the snapshot store: the daily sync alarm, retries, and the message
 * handler behind ./messages.
 */
import { type Db, getMeta, openFoodishDb, setMeta } from './db';
import { findByGtin, findBySku, findBySkus, readSyncStatus } from './lookup';
import {
  LOOKUP_GTIN_MESSAGE,
  LOOKUP_SKU_MESSAGE,
  LOOKUP_SKUS_MESSAGE,
  type StoreReply,
  StoreRequest,
  type StoreResponses,
  SYNC_NOW_MESSAGE,
  SYNC_STATUS_MESSAGE,
  type SyncOutcome,
} from './messages';
import { type SyncResult, syncOnce } from './sync';

export const SYNC_ALARM = 'foodish-sync';
export const SYNC_RETRY_ALARM = 'foodish-sync-retry';
const SYNC_PERIOD_MINUTES = 24 * 60;
const SYNC_PERIOD_MS = SYNC_PERIOD_MINUTES * 60 * 1000;

/** Delay before retry 1, 2 and 3 after a failed attempt. */
export const RETRY_BACKOFF_MINUTES = [5, 30, 120] as const;
/** One scheduled attempt plus at most RETRY_BACKOFF_MINUTES.length retries per day. */
export const MAX_ATTEMPTS_PER_DAY = 1 + RETRY_BACKOFF_MINUTES.length;

/** Calendar day in AEST (UTC+10, no DST), the same clock as Manifest.saltDay. */
export function aestDay(date: Date): string {
  return new Date(date.getTime() + 10 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export interface SyncRunnerDeps {
  getDb: () => Promise<Db>;
  sync: (db: Db) => Promise<SyncResult>;
  scheduleRetry: (delayInMinutes: number) => void;
  now?: () => Date;
}

/**
 * Runs a sync at most MAX_ATTEMPTS_PER_DAY times per AEST day (every trigger counts) and
 * schedules a retry with backoff after a failure. Concurrent calls share one run.
 */
export function createSyncRunner(deps: SyncRunnerDeps) {
  const now = () => deps.now?.() ?? new Date();
  let running: Promise<SyncOutcome> | null = null;

  async function attempt(): Promise<SyncOutcome> {
    const db = await deps.getDb();
    const day = aestDay(now());
    const prev = await getMeta(db, 'attempts');
    const count = prev?.day === day ? prev.count : 0;
    if (count >= MAX_ATTEMPTS_PER_DAY) return 'skipped';
    const attempts = {
      day,
      count: count + 1,
      lastError: prev?.day === day ? prev.lastError : null,
    };
    await setMeta(db, 'attempts', attempts);
    try {
      await deps.sync(db);
      await setMeta(db, 'attempts', { ...attempts, lastError: null });
      return 'synced';
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.warn('[foodish] sync failed', message);
      await setMeta(db, 'attempts', { ...attempts, lastError: message });
      const delay = RETRY_BACKOFF_MINUTES[attempts.count - 1];
      if (delay !== undefined) deps.scheduleRetry(delay);
      return 'failed';
    }
  }

  /** Sync now (subject to the daily budget). Never rejects. */
  function run(): Promise<SyncOutcome> {
    running ??= attempt()
      .catch((e): SyncOutcome => {
        console.warn('[foodish] sync error', e);
        return 'failed';
      })
      .finally(() => {
        running = null;
      });
    return running;
  }

  /** Sync if the last successful sync was more than 24 hours ago (or never happened). */
  async function runIfStale(): Promise<void> {
    const db = await deps.getDb();
    const last = await getMeta(db, 'lastSyncAt');
    if (last === undefined || now().getTime() - Date.parse(last) > SYNC_PERIOD_MS) {
      await run();
    }
  }

  return { run, runIfStale };
}

/** Answer one store request. Exported for tests. */
export async function handleStoreRequest(
  db: Db,
  request: StoreRequest,
  syncNow: () => Promise<SyncOutcome>,
): Promise<StoreResponses[StoreRequest['type']]> {
  switch (request.type) {
    case SYNC_NOW_MESSAGE: {
      const outcome = await syncNow();
      return { outcome, status: await readSyncStatus(db) };
    }
    case LOOKUP_SKU_MESSAGE:
      return findBySku(db, request.retailer, request.sku);
    case LOOKUP_SKUS_MESSAGE:
      return findBySkus(db, request.retailer, request.skus);
    case LOOKUP_GTIN_MESSAGE:
      return findByGtin(db, request.gtin);
    case SYNC_STATUS_MESSAGE:
      return readSyncStatus(db);
  }
}

function isExtensionPage(url: string | undefined): boolean {
  return url?.startsWith(browser.runtime.getURL('/')) === true;
}

/** Background: register the sync alarm, triggers and the store message handler. */
export function setupSnapshotSync() {
  let dbPromise: Promise<Db> | null = null;
  const getDb = () => {
    dbPromise ??= openFoodishDb().catch((e) => {
      dbPromise = null;
      throw e;
    });
    return dbPromise;
  };

  const runner = createSyncRunner({
    getDb,
    sync: (db) => syncOnce({ db, fetch: (input, init) => fetch(input, init) }),
    scheduleRetry: (delayInMinutes) => {
      browser.alarms.create(SYNC_RETRY_ALARM, { delayInMinutes });
    },
  });

  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (sender.id !== browser.runtime.id) return;
    const parsed = StoreRequest.safeParse(message);
    if (!parsed.success) return;
    // Only extension pages (the popup) may start a sync; content scripts only read.
    if (parsed.data.type === SYNC_NOW_MESSAGE && !isExtensionPage(sender.url)) return;
    getDb()
      .then((db) => handleStoreRequest(db, parsed.data, runner.run))
      .then(
        (value) => sendResponse({ ok: true, value } satisfies StoreReply<unknown>),
        (e) => sendResponse({ ok: false, error: String(e) } satisfies StoreReply<unknown>),
      );
    // Keep the channel open for the asynchronous sendResponse (Chrome and Firefox).
    return true;
  });

  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === SYNC_ALARM || alarm.name === SYNC_RETRY_ALARM) void runner.run();
  });

  browser.runtime.onInstalled.addListener(() => void runner.runIfStale());
  browser.runtime.onStartup.addListener(() => void runner.runIfStale());

  // Create the alarm only if it doesn't exist: re-creating it on every service-worker
  // start would reset the timer and could stop it from ever firing.
  void browser.alarms.get(SYNC_ALARM).then((existing) => {
    if (!existing) {
      browser.alarms.create(SYNC_ALARM, {
        delayInMinutes: SYNC_PERIOD_MINUTES,
        periodInMinutes: SYNC_PERIOD_MINUTES,
      });
    }
  });

  return runner;
}
