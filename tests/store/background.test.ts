import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  aestDay,
  createSyncRunner,
  handleStoreRequest,
  MAX_ATTEMPTS_PER_DAY,
  RETRY_BACKOFF_MINUTES,
  SYNC_ALARM,
  setupSnapshotSync,
} from '../../src/store/background';
import { type Db, getMeta, openFoodishDb, setMeta } from '../../src/store/db';
import {
  getSyncStatus,
  LOOKUP_GTIN_MESSAGE,
  LOOKUP_SKU_MESSAGE,
  LOOKUP_SKUS_MESSAGE,
  lookupByGtin,
  lookupBySku,
  StoreRequest,
  StoreUnavailableError,
  SYNC_STATUS_MESSAGE,
} from '../../src/store/messages';
import type { SyncResult } from '../../src/store/sync';
import { gtin13, record } from './fixtures';

let dbCounter = 0;
let db: Db;
beforeEach(async () => {
  fakeBrowser.reset();
  db = await openFoodishDb(`foodish-bg-test-${dbCounter++}`);
});

const OK: SyncResult = { kind: 'up-to-date', snapshotVersion: 1, skipped: 0, rulesUpdated: false };

function runner(sync: () => Promise<SyncResult>, now: () => Date) {
  const scheduleRetry = vi.fn();
  const syncFn = vi.fn(sync);
  const r = createSyncRunner({ getDb: async () => db, sync: syncFn, scheduleRetry, now });
  return { ...r, scheduleRetry, syncFn };
}

describe('aestDay', () => {
  it('uses UTC+10', () => {
    expect(aestDay(new Date('2026-11-30T13:59:00Z'))).toBe('2026-11-30');
    expect(aestDay(new Date('2026-11-30T14:00:00Z'))).toBe('2026-12-01');
  });
});

describe('sync runner', () => {
  it('retries with backoff, at most 3 times per day, then resumes the next day', async () => {
    let now = new Date('2026-11-30T00:00:00Z');
    const r = runner(
      () => Promise.reject(new Error('offline')),
      () => now,
    );

    for (let i = 0; i < MAX_ATTEMPTS_PER_DAY + 2; i++) await r.run();

    expect(r.syncFn).toHaveBeenCalledTimes(4);
    expect(r.scheduleRetry.mock.calls.map((c) => c[0])).toEqual([...RETRY_BACKOFF_MINUTES]);
    expect(await getMeta(db, 'attempts')).toEqual({
      day: '2026-11-30',
      count: 4,
      lastError: 'offline',
    });

    now = new Date('2026-12-01T00:00:00Z');
    await r.run();
    expect(r.syncFn).toHaveBeenCalledTimes(5);
  });

  it('clears the error after a success and schedules no retry', async () => {
    let fail = true;
    const r = runner(
      () => (fail ? Promise.reject(new Error('boom')) : Promise.resolve(OK)),
      () => new Date('2026-11-30T00:00:00Z'),
    );
    await r.run();
    fail = false;
    await r.run();
    expect(r.scheduleRetry).toHaveBeenCalledTimes(1);
    expect((await getMeta(db, 'attempts'))?.lastError).toBeNull();
  });

  it('shares one run between concurrent triggers', async () => {
    const r = runner(
      () => Promise.resolve(OK),
      () => new Date('2026-11-30T00:00:00Z'),
    );
    await Promise.all([r.run(), r.run(), r.run()]);
    expect(r.syncFn).toHaveBeenCalledTimes(1);
  });

  it('runIfStale syncs only when the last sync is over 24 hours old or missing', async () => {
    const now = new Date('2026-11-30T12:00:00Z');
    const r = runner(
      () => Promise.resolve(OK),
      () => now,
    );
    await r.runIfStale();
    expect(r.syncFn).toHaveBeenCalledTimes(1);

    await setMeta(db, 'lastSyncAt', '2026-11-29T13:00:00Z');
    await r.runIfStale();
    expect(r.syncFn).toHaveBeenCalledTimes(1);

    await setMeta(db, 'lastSyncAt', '2026-11-29T11:00:00Z');
    await r.runIfStale();
    expect(r.syncFn).toHaveBeenCalledTimes(2);
  });
});

describe('store requests', () => {
  beforeEach(async () => {
    await db.put('listings', record(1));
    await db.put('listings', record(2));
  });

  it('validates request shapes', () => {
    expect(
      StoreRequest.safeParse({ type: LOOKUP_SKU_MESSAGE, retailer: 'coles', sku: '1' }).success,
    ).toBe(true);
    expect(
      StoreRequest.safeParse({ type: LOOKUP_SKU_MESSAGE, retailer: 'aldi', sku: '1' }).success,
    ).toBe(false);
    expect(
      StoreRequest.safeParse({ type: LOOKUP_SKU_MESSAGE, retailer: 'coles', sku: 'a:b' }).success,
    ).toBe(false);
    expect(StoreRequest.safeParse({ type: LOOKUP_GTIN_MESSAGE, gtin: 'abc' }).success).toBe(false);
    const batch = (skus: string[]) =>
      StoreRequest.safeParse({ type: LOOKUP_SKUS_MESSAGE, retailer: 'coles', skus }).success;
    expect(batch(['1', '2'])).toBe(true);
    expect(batch([])).toBe(false);
    expect(batch(['1', 'a b'])).toBe(false);
    expect(batch(Array.from({ length: 201 }, (_, i) => String(i)))).toBe(false);
    expect(StoreRequest.safeParse({ type: SYNC_STATUS_MESSAGE, extra: 1 }).success).toBe(false);
  });

  it('answers lookups and status from the database', async () => {
    expect(
      await handleStoreRequest(db, { type: LOOKUP_SKU_MESSAGE, retailer: 'coles', sku: '100002' }),
    ).toMatchObject({ key: 'coles:100002' });
    expect(
      await handleStoreRequest(db, { type: LOOKUP_SKU_MESSAGE, retailer: 'coles', sku: '1' }),
    ).toBeNull();
    expect(
      await handleStoreRequest(db, {
        type: LOOKUP_SKUS_MESSAGE,
        retailer: 'coles',
        skus: ['100002', '1', '100001'],
      }),
    ).toEqual([record(2), null, null]);
    expect(await handleStoreRequest(db, { type: LOOKUP_GTIN_MESSAGE, gtin: gtin13(1) })).toEqual([
      record(1),
    ]);
    expect(await handleStoreRequest(db, { type: SYNC_STATUS_MESSAGE })).toMatchObject({
      records: 2,
      snapshotVersion: null,
      lastSyncAt: null,
    });
  });
});

/** sendMessage's typings say it resolves to void; the store replies with an envelope. */
function mockSendMessage() {
  return vi.spyOn(fakeBrowser.runtime, 'sendMessage') as unknown as Mock<
    (message: unknown) => Promise<unknown>
  >;
}

describe('content-script client', () => {
  it('sends typed requests and unwraps the reply', async () => {
    const send = mockSendMessage()
      .mockResolvedValueOnce({ ok: true, value: record(1) })
      .mockResolvedValueOnce({ ok: true, value: [] })
      .mockResolvedValueOnce({ ok: true, value: { records: 0 } });
    expect(await lookupBySku('woolworths', '100001')).toEqual(record(1));
    expect(await lookupByGtin(gtin13(5))).toEqual([]);
    expect(await getSyncStatus()).toEqual({ records: 0 });
    expect(send.mock.calls.map((c) => c[0])).toEqual([
      { type: LOOKUP_SKU_MESSAGE, retailer: 'woolworths', sku: '100001' },
      { type: LOOKUP_GTIN_MESSAGE, gtin: gtin13(5) },
      { type: SYNC_STATUS_MESSAGE },
    ]);
  });

  it('throws StoreUnavailableError on an error reply or no reply', async () => {
    mockSendMessage()
      .mockResolvedValueOnce({ ok: false, error: 'db closed' })
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Receiving end does not exist'));
    await expect(lookupBySku('coles', '1')).rejects.toBeInstanceOf(StoreUnavailableError);
    await expect(lookupBySku('coles', '1')).rejects.toBeInstanceOf(StoreUnavailableError);
    await expect(lookupBySku('coles', '1')).rejects.toBeInstanceOf(StoreUnavailableError);
  });
});

describe('setupSnapshotSync', () => {
  it('creates the daily alarm only if it is missing', async () => {
    const create = vi.spyOn(fakeBrowser.alarms, 'create');
    setupSnapshotSync();
    await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith(SYNC_ALARM, {
      delayInMinutes: 1440,
      periodInMinutes: 1440,
    });

    create.mockClear();
    setupSnapshotSync();
    await new Promise((r) => setTimeout(r, 10));
    expect(create).not.toHaveBeenCalled();
  });
});
