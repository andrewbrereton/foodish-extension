/**
 * Daily sync of the local snapshot from R2 (issues #15 and #41).
 *
 * 1. GET the manifest (no-cache) and validate it. Every file URL in it must be on
 *    data.foodish.fyi, or the whole manifest is rejected.
 * 2. Download the extract rules if their checksum changed.
 * 3. Listings: nothing to do if the local version equals the manifest's; otherwise apply the
 *    chain of deltas from the local version, or download the full snapshot on first run,
 *    when the local copy is more than 30 days old, or when no delta chain exists.
 * 4. Every file's SHA-256 is checked against the manifest before it is parsed. The checksum
 *    covers the bytes as stored and served (gzip-compressed for `.gz`); see
 *    src/contract/README.md, "Files on R2".
 * 5. Deltas are small: they are downloaded and parsed first, then written with the meta in
 *    one IndexedDB transaction.
 * 6. The full snapshot is large (tens of MB of JSON at ~50k listings), so it is never held
 *    parsed or decompressed in memory. Only the compressed bytes are kept (to check the
 *    checksum, which WebCrypto can't compute incrementally); they are gunzipped as a stream,
 *    split into records by JsonObjectStream, and written to the staging listing store in
 *    batches of SNAPSHOT_BATCH_SIZE. Once every batch is written and the header checks out,
 *    one transaction flips meta.activeListings to the staging store along with the version,
 *    salt and rules (see db.ts). The old store is then cleared.
 *
 * Any failure (network, checksum, format, storage) leaves the live copy exactly as it was.
 * The staging store is cleared when a full sync fails, and at the start of every sync in
 * case a previous one was cut short (the service worker can be stopped at any time).
 *
 * Records are parsed one at a time and invalid ones are skipped (src/contract/README.md,
 * compatibility rule 5), so an old install survives enum values added by a newer contract.
 */
import { z } from 'zod';
import { Delta, ListingKey, Manifest, Snapshot, SnapshotRecord } from '@/src/contract';
import {
  activeListingStore,
  type Db,
  getMeta,
  type ListingStore,
  type MetaKey,
  type MetaValues,
  otherListingStore,
  type StoredRules,
} from './db';
import { JsonObjectStream } from './json-stream';

export const DATA_HOST = 'data.foodish.fyi';
export const MANIFEST_URL = `https://${DATA_HOST}/manifest.json`;

/** A local copy older than this is replaced by the full snapshot instead of deltas. */
export const MAX_DELTA_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Records per IndexedDB transaction while streaming a full snapshot into staging. */
export const SNAPSHOT_BATCH_SIZE = 2000;

export type SyncErrorCode =
  | 'network'
  | 'http'
  | 'manifest'
  | 'domain'
  | 'checksum'
  | 'format'
  | 'storage';

export class SyncError extends Error {
  constructor(
    readonly code: SyncErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'SyncError';
  }
}

export interface SyncDeps {
  db: Db;
  fetch: typeof fetch;
  now?: () => Date;
  /** Where to report skipped records. Defaults to console.warn. */
  warn?: (message: string) => void;
  /** Records per staging transaction. Defaults to SNAPSHOT_BATCH_SIZE (tests set it lower). */
  batchSize?: number;
}

export interface SyncResult {
  kind: 'up-to-date' | 'delta' | 'full';
  snapshotVersion: number;
  /** Records or removal keys that failed validation and were skipped. */
  skipped: number;
  rulesUpdated: boolean;
}

type ManifestDelta = Manifest['deltas'][number];

const FETCH_INIT: RequestInit = {
  credentials: 'omit',
  referrerPolicy: 'no-referrer',
  // A redirect could leave data.foodish.fyi; treat it as an error instead.
  redirect: 'error',
};

/** True for https://data.foodish.fyi/… with no port or credentials. */
export function isDataUrl(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return (
    u.protocol === 'https:' &&
    u.hostname === DATA_HOST &&
    u.port === '' &&
    u.username === '' &&
    u.password === ''
  );
}

/**
 * The deltas that take `from` to `to`, in order, or null if there is no such chain. At each
 * step it takes the delta that jumps furthest without passing `to`.
 */
export function findDeltaChain(
  deltas: readonly ManifestDelta[],
  from: number,
  to: number,
): ManifestDelta[] | null {
  const chain: ManifestDelta[] = [];
  let current = from;
  while (current !== to) {
    let next: ManifestDelta | undefined;
    for (const d of deltas) {
      if (d.from === current && d.to > current && d.to <= to && (!next || d.to > next.to)) {
        next = d;
      }
    }
    if (!next) return null;
    chain.push(next);
    current = next.to;
  }
  return chain;
}

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  let hex = '';
  for (const b of digest) hex += b.toString(16).padStart(2, '0');
  return hex;
}

async function get(fetchFn: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetchFn(url, { ...FETCH_INIT, ...init });
  } catch (e) {
    throw new SyncError('network', `GET ${url} failed: ${(e as Error).message}`);
  }
  if (!res.ok) throw new SyncError('http', `GET ${url} returned ${res.status}`);
  return res;
}

async function fetchManifest(fetchFn: typeof fetch): Promise<Manifest> {
  const res = await get(fetchFn, MANIFEST_URL, { cache: 'no-cache' });
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new SyncError('manifest', 'manifest is not JSON');
  }
  const parsed = Manifest.safeParse(json);
  if (!parsed.success) throw new SyncError('manifest', `invalid manifest: ${parsed.error.message}`);
  const manifest = parsed.data;
  const urls = [manifest.snapshot.url, manifest.rules.url, ...manifest.deltas.map((d) => d.url)];
  const offDomain = urls.find((u) => !isDataUrl(u));
  if (offDomain) throw new SyncError('domain', `manifest URL is not on ${DATA_HOST}: ${offDomain}`);
  return manifest;
}

/** Download a file and check its SHA-256 (over the bytes as served) against the manifest. */
async function downloadVerifiedBytes(
  fetchFn: typeof fetch,
  url: string,
  sha256: string,
): Promise<ArrayBuffer> {
  const res = await get(fetchFn, url, {});
  let bytes: ArrayBuffer;
  try {
    bytes = await res.arrayBuffer();
  } catch (e) {
    throw new SyncError('network', `GET ${url} failed: ${(e as Error).message}`);
  }
  const actual = await sha256Hex(bytes);
  if (actual !== sha256) {
    throw new SyncError(
      'checksum',
      `SHA-256 mismatch for ${url}: expected ${sha256}, got ${actual}`,
    );
  }
  return bytes;
}

function isGzip(bytes: ArrayBuffer): boolean {
  const head = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  return head[0] === 0x1f && head[1] === 0x8b;
}

/** Bytes to UTF-8 text, gunzipped first if they start with the gzip magic bytes. */
async function decodeText(bytes: ArrayBuffer, url: string): Promise<string> {
  try {
    if (isGzip(bytes)) {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      return await new Response(stream).text();
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (e) {
    throw new SyncError('format', `cannot decode ${url}: ${(e as Error).message}`);
  }
}

/**
 * Download a small file (rules, delta), check its SHA-256 against the manifest, then decode
 * it as text (gunzipping it first if it starts with the gzip magic bytes, whatever the URL
 * says, so an uncompressed file at a `.gz` URL still decodes).
 */
async function downloadVerified(fetchFn: typeof fetch, url: string, sha256: string) {
  return decodeText(await downloadVerifiedBytes(fetchFn, url, sha256), url);
}

const STREAM_CHUNK_BYTES = 64 * 1024;

/**
 * The bytes as a stream of text chunks, gunzipped on the fly if they start with the gzip
 * magic bytes. The source chunks are views of `bytes`, not copies.
 */
function textChunks(bytes: ArrayBuffer): ReadableStream<string> {
  let offset = 0;
  const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (offset >= bytes.byteLength) {
        controller.close();
        return;
      }
      const end = Math.min(offset + STREAM_CHUNK_BYTES, bytes.byteLength);
      controller.enqueue(new Uint8Array(bytes, offset, end - offset));
      offset = end;
    },
  });
  const plain = isGzip(bytes) ? source.pipeThrough(new DecompressionStream('gzip')) : source;
  return plain.pipeThrough(new TextDecoderStream('utf-8', { fatal: true }));
}

function parseJson(text: string, url: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new SyncError('format', `${url} is not JSON`);
  }
}

/** The snapshot's fields other than `records`, which are streamed and validated one by one. */
const SnapshotHeader = Snapshot.omit({ records: true });
/** Delta envelopes are validated as a whole; the records inside one by one. */
const DeltaEnvelope = Delta.extend({
  upserts: z.array(z.unknown()),
  removes: z.array(z.unknown()),
});

function parseRecords(items: unknown[]): { records: SnapshotRecord[]; skipped: number } {
  const records: SnapshotRecord[] = [];
  let skipped = 0;
  for (const item of items) {
    const r = SnapshotRecord.safeParse(item);
    if (r.success) records.push(r.data);
    else skipped++;
  }
  return { records, skipped };
}

interface ParsedDelta {
  upserts: SnapshotRecord[];
  removes: ListingKey[];
  skipped: number;
}

function parseDelta(json: unknown, entry: ManifestDelta): ParsedDelta {
  const env = DeltaEnvelope.safeParse(json);
  if (!env.success) throw new SyncError('format', `invalid delta ${entry.url}`);
  if (env.data.from !== entry.from || env.data.to !== entry.to) {
    throw new SyncError('format', `delta ${entry.url} does not match the manifest`);
  }
  const { records, skipped } = parseRecords(env.data.upserts);
  const removes: ListingKey[] = [];
  // An upsert that fails validation means the server changed that listing. Drop the old local
  // copy (if the key is readable) so it reads as unknown, not as stale data.
  const parsedKeys = new Set(records.map((r) => r.key));
  for (const item of env.data.upserts) {
    const k = ListingKey.safeParse((item as { key?: unknown } | null)?.key);
    if (k.success && !parsedKeys.has(k.data)) removes.push(k.data);
  }
  let badRemoves = 0;
  for (const key of env.data.removes) {
    const k = ListingKey.safeParse(key);
    if (k.success) removes.push(k.data);
    else badRemoves++;
  }
  return { upserts: records, removes, skipped: skipped + badRemoves };
}

/**
 * Stream the verified snapshot bytes into the (empty) staging store in batches. Throws
 * SyncError on a format or storage problem; the caller clears the staging store.
 * Returns the number of records skipped as invalid.
 */
async function streamSnapshotInto(
  db: Db,
  staging: ListingStore,
  bytes: ArrayBuffer,
  url: string,
  version: number,
  batchSize: number,
): Promise<number> {
  const batch: SnapshotRecord[] = [];
  let skipped = 0;
  const parser = new JsonObjectStream('records', (item) => {
    const r = SnapshotRecord.safeParse(item);
    if (r.success) batch.push(r.data);
    else skipped++;
  });

  /** Write `records` to the staging store in one transaction. */
  const write = async (records: SnapshotRecord[]) => {
    try {
      const tx = db.transaction(staging, 'readwrite');
      await Promise.all([...records.map((r) => tx.store.put(r)), tx.done]);
    } catch (e) {
      throw new SyncError('storage', `cannot write the snapshot: ${(e as Error).message}`);
    }
  };

  const reader = textChunks(bytes).getReader();
  try {
    for (;;) {
      let chunk: ReadableStreamReadResult<string>;
      try {
        chunk = await reader.read();
        if (!chunk.done) parser.push(chunk.value);
        else parser.end();
      } catch (e) {
        throw new SyncError('format', `cannot read snapshot ${url}: ${(e as Error).message}`);
      }
      // Write full batches before reading on, so at most about one batch is held in memory.
      while (batch.length >= batchSize) await write(batch.splice(0, batchSize));
      if (chunk.done) {
        if (batch.length > 0) await write(batch.splice(0));
        break;
      }
    }
  } catch (e) {
    // Stop the decompressor rather than leave it holding buffers until garbage collection.
    await reader.cancel().catch(() => {});
    throw e;
  }

  const header = SnapshotHeader.safeParse(parser.fields);
  if (!header.success || !parser.sawArray) {
    throw new SyncError('format', `invalid snapshot ${url}`);
  }
  if (header.data.version !== version) {
    throw new SyncError('format', `snapshot ${url} does not match the manifest version`);
  }
  return skipped;
}

type Plan =
  | { kind: 'up-to-date' }
  | { kind: 'delta'; deltas: ParsedDelta[] }
  | { kind: 'full'; bytes: ArrayBuffer };

export async function syncOnce(deps: SyncDeps): Promise<SyncResult> {
  const { db, fetch: fetchFn } = deps;
  const now = deps.now?.() ?? new Date();
  const warn = deps.warn ?? ((m: string) => console.warn(`[foodish] ${m}`));
  const batchSize = deps.batchSize ?? SNAPSHOT_BATCH_SIZE;

  // Syncs never overlap (createSyncRunner shares one run), so anything in the staging store
  // is left over from a sync that was cut short.
  const active = await activeListingStore(db);
  const staging = otherListingStore(active);
  await db.clear(staging);

  const manifest = await fetchManifest(fetchFn);
  const target = manifest.snapshot.version;

  const [localVersion, lastSyncAt, localRules] = await Promise.all([
    getMeta(db, 'snapshotVersion'),
    getMeta(db, 'lastSyncAt'),
    getMeta(db, 'rules'),
  ]);

  // Rules.
  let rules: StoredRules | null = null;
  if (localRules?.sha256 !== manifest.rules.sha256) {
    const { url, sha256, version } = manifest.rules;
    rules = { version, sha256, json: parseJson(await downloadVerified(fetchFn, url, sha256), url) };
  }

  // Listings: download and verify (and for deltas, parse) before writing anything.
  let plan: Plan;
  let skipped = 0;
  if (localVersion === target) {
    plan = { kind: 'up-to-date' };
  } else {
    const fresh =
      localVersion !== undefined &&
      lastSyncAt !== undefined &&
      now.getTime() - Date.parse(lastSyncAt) <= MAX_DELTA_AGE_MS;
    const chain = fresh ? findDeltaChain(manifest.deltas, localVersion, target) : null;
    if (chain) {
      const deltas: ParsedDelta[] = [];
      for (const entry of chain) {
        const text = await downloadVerified(fetchFn, entry.url, entry.sha256);
        const delta = parseDelta(parseJson(text, entry.url), entry);
        skipped += delta.skipped;
        deltas.push(delta);
      }
      plan = { kind: 'delta', deltas };
    } else {
      const { url, sha256 } = manifest.snapshot;
      plan = { kind: 'full', bytes: await downloadVerifiedBytes(fetchFn, url, sha256) };
    }
  }

  if (plan.kind === 'full') {
    try {
      skipped = await streamSnapshotInto(
        db,
        staging,
        plan.bytes,
        manifest.snapshot.url,
        target,
        batchSize,
      );
    } catch (e) {
      await clearQuietly(db, staging, warn);
      throw e;
    }
  }
  if (skipped > 0) warn(`sync skipped ${skipped} invalid record(s)`);

  // Commit in one transaction: all of it lands, or none of it. For a full snapshot this is
  // the pointer flip; the records are already in the staging store.
  const stores: ('meta' | ListingStore)[] = plan.kind === 'delta' ? ['meta', active] : ['meta'];
  const tx = db.transaction(stores, 'readwrite');
  const meta = tx.objectStore('meta');
  const writes: Promise<unknown>[] = [];
  const putMeta = <K extends MetaKey>(key: K, value: MetaValues[K]) =>
    writes.push(meta.put(value, key));

  if (plan.kind === 'delta') {
    const listings = tx.objectStore(active);
    for (const d of plan.deltas) {
      for (const key of d.removes) writes.push(listings.delete(key));
      for (const r of d.upserts) writes.push(listings.put(r));
    }
  } else if (plan.kind === 'full') {
    putMeta('activeListings', staging);
  }
  putMeta('snapshotVersion', target);
  putMeta('lastSyncAt', now.toISOString());
  putMeta('salt', { dailySalt: manifest.dailySalt, saltDay: manifest.saltDay });
  if (rules) putMeta('rules', rules);
  try {
    await Promise.all([...writes, tx.done]);
  } catch (e) {
    if (plan.kind === 'full') await clearQuietly(db, staging, warn);
    throw e;
  }

  // The old copy is no longer read. If this fails (or the worker stops first), the next
  // sync clears it as a leftover staging store.
  if (plan.kind === 'full') await clearQuietly(db, active, warn);

  return { kind: plan.kind, snapshotVersion: target, skipped, rulesUpdated: rules !== null };
}

async function clearQuietly(db: Db, store: ListingStore, warn: (m: string) => void) {
  try {
    await db.clear(store);
  } catch (e) {
    warn(`cannot clear ${store}: ${(e as Error).message}`);
  }
}
