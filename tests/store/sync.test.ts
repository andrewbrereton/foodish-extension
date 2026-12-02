import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activeListingStore,
  type Db,
  getMeta,
  type ListingStore,
  openFoodishDb,
  otherListingStore,
} from '../../src/store/db';
import { findByGtin, findBySku, readSyncStatus } from '../../src/store/lookup';
import {
  findDeltaChain,
  isDataUrl,
  MANIFEST_URL,
  SNAPSHOT_BATCH_SIZE,
  SyncError,
  syncOnce,
} from '../../src/store/sync';
import {
  BASE,
  buildServer,
  deltaFile,
  gtin13,
  hex64,
  RULES,
  record,
  snapshotFile,
} from './fixtures';

const NOW = new Date('2026-11-30T12:00:00Z');
let dbCounter = 0;
let db: Db;

beforeEach(async () => {
  db = await openFoodishDb(`foodish-test-${dbCounter++}`);
});

function run(fetchFn: typeof fetch, now = NOW, warn = vi.fn()) {
  return syncOnce({ db, fetch: fetchFn, now: () => now, warn });
}

/** Keys in the live listing store. */
async function keys(): Promise<string[]> {
  return (await db.getAllKeys(await activeListingStore(db))).sort();
}

/** Seed the local store at version 1 with records 1..4, as if synced at `at`. */
async function seedV1(at = '2026-11-29T12:00:00Z') {
  const server = await buildServer({
    snapshot: {
      version: 1,
      file: snapshotFile(
        1,
        [1, 2, 3, 4].map((n) => record(n)),
      ),
    },
  });
  await run(server.fetch, new Date(at));
}

describe('first run (full snapshot)', () => {
  it('stores the records, salt, rules and version, and skips invalid records', async () => {
    const records = [
      record(1),
      record(2, { gtin: null }),
      record(3, { status: 'retired' as never }), // enum value from a newer contract
      { key: 'not a key' },
      record(4),
    ];
    const server = await buildServer({
      snapshot: { version: 5, file: snapshotFile(5, records), gzip: true },
      salt: { dailySalt: 'c2FsdA==', saltDay: '2026-11-30' },
    });
    const warn = vi.fn();

    const result = await run(server.fetch, NOW, warn);

    expect(result).toEqual({ kind: 'full', snapshotVersion: 5, skipped: 2, rulesUpdated: true });
    expect(warn).toHaveBeenCalledWith('sync skipped 2 invalid record(s)');
    expect(await keys()).toEqual(['coles:100002', 'coles:100004', 'woolworths:100001']);
    expect(await getMeta(db, 'salt')).toEqual({ dailySalt: 'c2FsdA==', saltDay: '2026-11-30' });
    expect(await getMeta(db, 'rules')).toEqual({
      version: '2026-11-30',
      sha256: server.manifest.rules.sha256,
      json: RULES,
    });
    expect(await readSyncStatus(db)).toEqual({
      snapshotVersion: 5,
      lastSyncAt: NOW.toISOString(),
      records: 3,
      rulesVersion: '2026-11-30',
      lastError: null,
    });
  });

  it('fetches the manifest with no-cache and no credentials', async () => {
    const server = await buildServer({ snapshot: { version: 1, file: snapshotFile(1, []) } });
    await run(server.fetch);
    const manifestCall = server.calls[0];
    expect(manifestCall?.url).toBe(MANIFEST_URL);
    expect(manifestCall?.init).toMatchObject({
      cache: 'no-cache',
      credentials: 'omit',
      redirect: 'error',
    });
  });

  it('looks records up by SKU and by GTIN', async () => {
    const server = await buildServer({
      snapshot: {
        version: 1,
        file: snapshotFile(1, [
          record(1),
          record(2),
          // The same product at the other retailer.
          record(3, { key: 'coles:999', gtin: gtin13(1) }),
        ]),
      },
    });
    await run(server.fetch);

    expect((await findBySku(db, 'woolworths', '100001'))?.contentHash).toBe(hex64(1));
    expect(await findBySku(db, 'coles', '100001')).toBeNull();
    const byGtin = await findByGtin(db, gtin13(1));
    expect(byGtin.map((r) => r.key).sort()).toEqual(['coles:999', 'woolworths:100001']);
    expect(await findByGtin(db, gtin13(77))).toEqual([]);
  });
});

describe('subsequent syncs', () => {
  it('does nothing but refresh the salt when already up to date', async () => {
    await seedV1();
    const server = await buildServer({
      snapshot: { version: 1, file: snapshotFile(1, []) },
      salt: { dailySalt: 'bmV3', saltDay: '2026-12-01' },
    });
    // Rules unchanged from the seed, so only the manifest is fetched.
    const result = await run(server.fetch);
    expect(result).toEqual({
      kind: 'up-to-date',
      snapshotVersion: 1,
      skipped: 0,
      rulesUpdated: false,
    });
    expect(server.calls.map((c) => c.url)).toEqual([MANIFEST_URL]);
    expect(await keys()).toHaveLength(4);
    expect(await getMeta(db, 'salt')).toEqual({ dailySalt: 'bmV3', saltDay: '2026-12-01' });
    expect(await getMeta(db, 'lastSyncAt')).toBe(NOW.toISOString());
  });

  it('applies a delta chain in order (removes, then upserts) and skips bad records', async () => {
    await seedV1();
    const server = await buildServer({
      snapshot: { version: 3, file: snapshotFile(3, []) },
      deltas: [
        {
          from: 1,
          to: 2,
          gzip: true,
          file: deltaFile(1, 2, [record(5), record(1, { versionId: 'v1b' })], ['coles:100002']),
        },
        {
          from: 2,
          to: 3,
          file: deltaFile(
            2,
            3,
            [
              record(6),
              record(7, { status: 'retired' as never }),
              record(5, { versionId: 'v5b' }),
              // Invalid update to a listing held locally: the stale copy must go.
              record(4, { status: 'retired' as never }),
            ],
            ['woolworths:100003', 'NOT A KEY'],
          ),
        },
        // An unrelated delta that must not be used.
        { from: 0, to: 3, file: deltaFile(0, 3, [record(99)], []) },
      ],
    });

    const result = await run(server.fetch);

    expect(result).toEqual({ kind: 'delta', snapshotVersion: 3, skipped: 3, rulesUpdated: false });
    expect(server.calls.map((c) => c.url)).toEqual([
      MANIFEST_URL,
      `${BASE}/delta-1-2.json.gz`,
      `${BASE}/delta-2-3.json`,
    ]);
    expect(await keys()).toEqual(['coles:100006', 'woolworths:100001', 'woolworths:100005']);
    expect((await findBySku(db, 'woolworths', '100001'))?.versionId).toBe('v1b');
    expect((await findBySku(db, 'woolworths', '100005'))?.versionId).toBe('v5b');
    expect(await getMeta(db, 'snapshotVersion')).toBe(3);
  });

  it('falls back to the full snapshot when there is no delta chain', async () => {
    await seedV1();
    const server = await buildServer({
      snapshot: { version: 4, file: snapshotFile(4, [record(10), record(11)]) },
      deltas: [{ from: 2, to: 4, file: deltaFile(2, 4, [], []) }],
    });
    const result = await run(server.fetch);
    expect(result.kind).toBe('full');
    // Replaced, not merged: records 1..4 are gone.
    expect(await keys()).toEqual(['coles:100010', 'woolworths:100011']);
  });

  it('gunzips by magic bytes, not by URL suffix', async () => {
    // Plain JSON at a .gz URL (as if the browser already decompressed it), and gzip at .json.
    const plain = await buildServer({
      snapshot: { version: 2, file: snapshotFile(2, [record(10)]), url: `${BASE}/s.json.gz` },
    });
    expect((await run(plain.fetch)).kind).toBe('full');
    const gz = await buildServer({
      snapshot: {
        version: 3,
        file: snapshotFile(3, [record(11)]),
        gzip: true,
        url: `${BASE}/s.json`,
      },
    });
    expect((await run(gz.fetch)).kind).toBe('full');
    expect(await keys()).toEqual(['woolworths:100011']);
  });

  it('downloads the full snapshot when the local copy is more than 30 days old', async () => {
    await seedV1('2026-10-30T11:00:00Z');
    const server = await buildServer({
      snapshot: { version: 2, file: snapshotFile(2, [record(10)]) },
      deltas: [{ from: 1, to: 2, file: deltaFile(1, 2, [record(20)], []) }],
    });
    const result = await run(server.fetch);
    expect(result.kind).toBe('full');
    expect(await keys()).toEqual(['coles:100010']);
  });

  it('downloads the full snapshot when the local version is ahead of the server', async () => {
    const seed = await buildServer({
      snapshot: { version: 9, file: snapshotFile(9, [record(1)]) },
    });
    await run(seed.fetch);
    const server = await buildServer({
      snapshot: { version: 8, file: snapshotFile(8, [record(2)]) },
    });
    expect((await run(server.fetch)).kind).toBe('full');
    expect(await getMeta(db, 'snapshotVersion')).toBe(8);
  });

  it('re-downloads the rules only when their checksum changes', async () => {
    await seedV1();
    const server = await buildServer({
      snapshot: { version: 1, file: snapshotFile(1, []) },
      rules: { rulesVersion: '2026-12-01', changed: true },
    });
    const result = await run(server.fetch);
    expect(result.rulesUpdated).toBe(true);
    expect((await getMeta(db, 'rules'))?.json).toEqual({
      rulesVersion: '2026-12-01',
      changed: true,
    });
  });
});

describe('failures leave the local copy unchanged', () => {
  async function snapshotOfDb() {
    return {
      listings: await db.getAll(await activeListingStore(db)),
      meta: await Promise.all(
        (['snapshotVersion', 'lastSyncAt', 'salt', 'rules'] as const).map((k) => getMeta(db, k)),
      ),
    };
  }

  async function expectSyncError(fetchFn: typeof fetch, code: SyncError['code']) {
    const err = await run(fetchFn).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SyncError);
    expect((err as SyncError).code).toBe(code);
  }

  it('aborts on a snapshot checksum mismatch', async () => {
    await seedV1();
    const before = await snapshotOfDb();
    const server = await buildServer(
      { snapshot: { version: 2, file: snapshotFile(2, [record(10)]) } },
      (m) => {
        m.snapshot.sha256 = hex64(0xbad);
      },
    );
    await expectSyncError(server.fetch, 'checksum');
    expect(await snapshotOfDb()).toEqual(before);
  });

  it('aborts on a checksum mismatch in the middle of a delta chain', async () => {
    await seedV1();
    const before = await snapshotOfDb();
    const server = await buildServer(
      {
        snapshot: { version: 3, file: snapshotFile(3, []) },
        deltas: [
          { from: 1, to: 2, file: deltaFile(1, 2, [record(5)], ['coles:100002']) },
          { from: 2, to: 3, file: deltaFile(2, 3, [record(6)], []) },
        ],
        rules: { changed: true },
      },
      (m) => {
        const second = m.deltas[1];
        if (second) second.sha256 = hex64(0xbad);
      },
    );
    await expectSyncError(server.fetch, 'checksum');
    // Neither the first delta, the new rules nor the new salt were written.
    expect(await snapshotOfDb()).toEqual(before);
  });

  it('aborts on a rules checksum mismatch', async () => {
    await seedV1();
    const before = await snapshotOfDb();
    const server = await buildServer(
      { snapshot: { version: 1, file: snapshotFile(1, []) }, rules: { x: 1 } },
      (m) => {
        m.rules.sha256 = hex64(1);
      },
    );
    await expectSyncError(server.fetch, 'checksum');
    expect(await snapshotOfDb()).toEqual(before);
  });

  it('rejects a manifest that points off data.foodish.fyi without fetching the file', async () => {
    const evil = 'https://data.foodish.fyi.example.com/snapshot.json';
    const server = await buildServer({
      snapshot: { version: 1, file: snapshotFile(1, [record(1)]), url: evil },
    });
    await expectSyncError(server.fetch, 'domain');
    expect(server.calls.map((c) => c.url)).toEqual([MANIFEST_URL]);
    expect(await getMeta(db, 'snapshotVersion')).toBeUndefined();
  });

  it('rejects an off-domain delta URL', async () => {
    await seedV1();
    const server = await buildServer({
      snapshot: { version: 2, file: snapshotFile(2, []) },
      deltas: [
        { from: 1, to: 2, file: deltaFile(1, 2, [], []), url: 'https://evil.example/d.json' },
      ],
    });
    await expectSyncError(server.fetch, 'domain');
  });

  it('fails on an invalid manifest, an HTTP error, or a snapshot whose version disagrees', async () => {
    const bad = await buildServer({ snapshot: { version: 1, file: snapshotFile(1, []) } });
    bad.files.set(MANIFEST_URL, new TextEncoder().encode('{"contractVersion":1}'));
    await expectSyncError(bad.fetch, 'manifest');

    const missing = await buildServer({ snapshot: { version: 1, file: snapshotFile(1, []) } });
    missing.files.delete(missing.manifest.snapshot.url);
    await expectSyncError(missing.fetch, 'http');

    const mismatched = await buildServer({ snapshot: { version: 2, file: snapshotFile(7, []) } });
    await expectSyncError(mismatched.fetch, 'format');
    expect(await getMeta(db, 'snapshotVersion')).toBeUndefined();
  });
});

describe('full snapshot: staging and swap', () => {
  /**
   * Count the staging batches written to a listing store: readwrite transactions on it,
   * minus the ones db.clear() opens.
   */
  function spyBatches(store: ListingStore, failOn?: number) {
    const transaction = db.transaction.bind(db);
    const clear = db.clear.bind(db);
    let txs = 0;
    let clears = 0;
    let failed = false;
    vi.spyOn(db, 'clear').mockImplementation(((name: never) => {
      if (name === store) clears++;
      return clear(name);
    }) as unknown as typeof db.clear);
    vi.spyOn(db, 'transaction').mockImplementation(((names: never, mode: never) => {
      if (names === store && mode === 'readwrite') {
        txs++;
        if (txs - clears === failOn && !failed) {
          failed = true;
          throw new DOMException('quota', 'QuotaExceededError');
        }
      }
      return transaction(names, mode);
    }) as unknown as typeof db.transaction);
    return () => txs - clears;
  }

  function runBatched(fetchFn: typeof fetch, batchSize?: number) {
    return syncOnce({ db, fetch: fetchFn, now: () => NOW, warn: vi.fn(), batchSize });
  }

  const recordsOf = (n: number, from = 100) =>
    Array.from({ length: n }, (_, i) => record(from + i));

  /** Seed version 1, and return the live store, the staging store and what the live one holds. */
  async function seed() {
    await seedV1();
    const live = await activeListingStore(db);
    return {
      live,
      staging: otherListingStore(live),
      listings: await db.getAll(live),
      meta: await Promise.all(
        (['snapshotVersion', 'lastSyncAt', 'salt', 'rules'] as const).map((k) => getMeta(db, k)),
      ),
    };
  }

  async function expectUnchanged(before: Awaited<ReturnType<typeof seed>>) {
    expect(await activeListingStore(db)).toBe(before.live);
    expect(await db.getAll(before.live)).toEqual(before.listings);
    expect(
      await Promise.all(
        (['snapshotVersion', 'lastSyncAt', 'salt', 'rules'] as const).map((k) => getMeta(db, k)),
      ),
    ).toEqual(before.meta);
    expect(await db.count(before.staging)).toBe(0);
  }

  it('starts in `listings` and keeps an existing copy there until the next full sync', async () => {
    // A copy written before the pointer existed (DB version 1) is read from `listings`.
    await db.put('listings', record(1));
    expect(await activeListingStore(db)).toBe('listings');
    expect((await findBySku(db, 'woolworths', '100001'))?.versionId).toBe('v1');
  });

  it('upgrades a version-1 database in place, keeping its copy live in `listings`', async () => {
    const name = `foodish-v1-${dbCounter++}`;
    const v1 = await openDB(name, 1, {
      upgrade(d) {
        d.createObjectStore('listings', { keyPath: 'key' }).createIndex('gtin', 'gtin');
        d.createObjectStore('meta');
      },
    });
    await v1.put('listings', record(1));
    await v1.put('meta', 1, 'snapshotVersion');
    v1.close();

    const upgraded = await openFoodishDb(name);
    expect([...upgraded.objectStoreNames].sort()).toEqual(['listings', 'listingsAlt', 'meta']);
    expect(await activeListingStore(upgraded)).toBe('listings');
    expect((await findBySku(upgraded, 'woolworths', '100001'))?.versionId).toBe('v1');
    expect(await getMeta(upgraded, 'snapshotVersion')).toBe(1);
    upgraded.close();
  });

  it('streams into the staging store in batches, then flips the pointer and clears the old copy', async () => {
    const { live, staging } = await seed();
    const server = await buildServer({
      snapshot: { version: 2, file: snapshotFile(2, recordsOf(10)), gzip: true },
    });
    const batches = spyBatches(staging);

    const result = await runBatched(server.fetch, 3);

    expect(result).toMatchObject({ kind: 'full', snapshotVersion: 2, skipped: 0 });
    expect(batches()).toBe(4); // 3 + 3 + 3 + 1
    expect(await activeListingStore(db)).toBe(staging);
    expect(await db.count(staging)).toBe(10);
    expect(await db.count(live)).toBe(0);
    expect((await findBySku(db, 'coles', '100100'))?.versionId).toBe('v100');
    expect(await readSyncStatus(db)).toMatchObject({ snapshotVersion: 2, records: 10 });

    // The next full sync goes back the other way.
    const next = await buildServer({
      snapshot: { version: 5, file: snapshotFile(5, recordsOf(2, 500)) },
    });
    await runBatched(next.fetch, 3);
    expect(await activeListingStore(db)).toBe(live);
    expect(await keys()).toEqual(['coles:100500', 'woolworths:100501']);
    expect(await db.count(staging)).toBe(0);
  });

  it('accepts the snapshot fields in any order', async () => {
    const file = snapshotFile(3, recordsOf(2));
    const { records, ...header } = file;
    const raw = `{"records":${JSON.stringify(records)},${JSON.stringify(header).slice(1)}`;
    const server = await buildServer({ snapshot: { version: 3, file, raw } });
    expect((await run(server.fetch)).kind).toBe('full');
    expect(await keys()).toHaveLength(2);
  });

  it('leaves the old copy untouched and staging empty when the stream breaks midway', async () => {
    const before = await seed();
    // A valid header and 10 records, then the file is cut off. The checksum matches what is
    // served, so this gets past verification and fails while streaming.
    const good = JSON.stringify(snapshotFile(2, recordsOf(10)));
    const raw = `${good.slice(0, good.lastIndexOf(']'))},{"key":"coles:1"`;
    const server = await buildServer({ snapshot: { version: 2, file: null, raw, gzip: true } });
    const batches = spyBatches(before.staging);

    const err = await runBatched(server.fetch, 3).catch((e: unknown) => e);

    expect((err as SyncError).code).toBe('format');
    expect(batches()).toBe(3); // three batches reached staging before the break
    await expectUnchanged(before);
  });

  it('leaves the old copy untouched when the header disagrees after records were staged', async () => {
    const before = await seed();
    const server = await buildServer({
      snapshot: { version: 2, file: snapshotFile(9, recordsOf(10)) },
    });
    const batches = spyBatches(before.staging);
    const err = await runBatched(server.fetch, 3).catch((e: unknown) => e);
    expect((err as SyncError).code).toBe('format');
    expect(batches()).toBe(4);
    await expectUnchanged(before);
  });

  it('reports a storage failure, keeps the old copy and clears staging', async () => {
    const before = await seed();
    const server = await buildServer({
      snapshot: { version: 2, file: snapshotFile(2, recordsOf(10)) },
    });
    spyBatches(before.staging, 2);
    const err = await runBatched(server.fetch, 3).catch((e: unknown) => e);
    expect((err as SyncError).code).toBe('storage');
    await expectUnchanged(before);
  });

  it('clears staging left behind by a sync that was cut short', async () => {
    const before = await seed();
    // As if the service worker stopped halfway through a full sync.
    await db.put(before.staging, record(77));
    const server = await buildServer({ snapshot: { version: 1, file: snapshotFile(1, []) } });
    expect((await run(server.fetch)).kind).toBe('up-to-date');
    expect(await db.count(before.staging)).toBe(0);
    expect(await keys()).toHaveLength(4);
  });

  it('streams a synthetic 50k-record snapshot in bounded batches', async () => {
    const total = 50_000;
    const file = snapshotFile(1, recordsOf(total));
    const server = await buildServer({ snapshot: { version: 1, file, gzip: true } });
    const gzipBytes = server.manifest.snapshot.bytes;
    const jsonBytes = JSON.stringify(file).length;
    const batches = spyBatches('listingsAlt');

    await runBatched(server.fetch);

    expect(await db.count('listingsAlt')).toBe(total);
    expect(batches()).toBe(Math.ceil(total / SNAPSHOT_BATCH_SIZE));
    // The sync holds the compressed bytes plus about one batch of records at a time, not
    // the decompressed text and every parsed record. These synthetic records compress far
    // better than real ones, so this only checks the order of magnitude.
    expect(gzipBytes).toBeLessThan(jsonBytes / 10);
  }, 60_000);
});

describe('isDataUrl', () => {
  it.each([
    ['https://data.foodish.fyi/snapshot.json', true],
    ['https://data.foodish.fyi/a/b/delta.json.gz', true],
    ['http://data.foodish.fyi/snapshot.json', false],
    ['https://data.foodish.fyi:8443/snapshot.json', false],
    ['https://user@data.foodish.fyi/snapshot.json', false],
    ['https://api.foodish.fyi/snapshot.json', false],
    ['https://data.foodish.fyi.example.com/snapshot.json', false],
    ['https://evil.example/data.foodish.fyi/snapshot.json', false],
    ['not a url', false],
  ])('%s → %s', (url, expected) => {
    expect(isDataUrl(url)).toBe(expected);
  });
});

describe('findDeltaChain', () => {
  const d = (from: number, to: number) => ({ from, to, url: `${BASE}/d`, sha256: hex64(0) });

  it('chains deltas, preferring the longest jump that does not overshoot', () => {
    const deltas = [d(1, 2), d(2, 3), d(1, 3), d(3, 4), d(3, 9)];
    expect(findDeltaChain(deltas, 1, 4)).toEqual([d(1, 3), d(3, 4)]);
  });

  it('returns an empty chain when already at the target and null when there is a gap', () => {
    expect(findDeltaChain([], 4, 4)).toEqual([]);
    expect(findDeltaChain([d(1, 2), d(3, 4)], 1, 4)).toBeNull();
    expect(findDeltaChain([d(1, 2)], 5, 2)).toBeNull();
  });
});
