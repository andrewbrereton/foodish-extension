/**
 * Daily sync of the local snapshot from R2 (issue #15).
 *
 * 1. GET the manifest (no-cache) and validate it. Every file URL in it must be on
 *    data.foodish.fyi, or the whole manifest is rejected.
 * 2. Download the extract rules if their checksum changed.
 * 3. Listings: nothing to do if the local version equals the manifest's; otherwise apply the
 *    chain of deltas from the local version, or download the full snapshot on first run,
 *    when the local copy is more than 30 days old, or when no delta chain exists.
 * 4. Every file's SHA-256 is checked against the manifest before it is parsed. Everything is
 *    downloaded and parsed first, then written in one IndexedDB transaction, so any failure
 *    (network, checksum, format) leaves the local copy exactly as it was.
 *
 * Records are parsed one at a time and invalid ones are skipped (src/contract/README.md,
 * compatibility rule 5), so an old install survives enum values added by a newer contract.
 */
import { z } from 'zod';
import { Delta, ListingKey, Manifest, Snapshot, SnapshotRecord } from '@/src/contract';
import { type Db, getMeta, type MetaKey, type MetaValues, type StoredRules } from './db';

export const DATA_HOST = 'data.foodish.fyi';
export const MANIFEST_URL = `https://${DATA_HOST}/manifest.json`;

/** A local copy older than this is replaced by the full snapshot instead of deltas. */
export const MAX_DELTA_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export type SyncErrorCode = 'network' | 'http' | 'manifest' | 'domain' | 'checksum' | 'format';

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

/**
 * Download a file, check its SHA-256 against the manifest, then decode it as text
 * (gunzipping it first if it starts with the gzip magic bytes, whatever the URL says, so a
 * file the browser already decompressed still decodes). The checksum covers the bytes as served.
 */
async function downloadVerified(fetchFn: typeof fetch, url: string, sha256: string) {
  const res = await get(fetchFn, url, {});
  const bytes = await res.arrayBuffer();
  const actual = await sha256Hex(bytes);
  if (actual !== sha256) {
    throw new SyncError(
      'checksum',
      `SHA-256 mismatch for ${url}: expected ${sha256}, got ${actual}`,
    );
  }
  try {
    const head = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
    if (head[0] === 0x1f && head[1] === 0x8b) {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      return await new Response(stream).text();
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (e) {
    throw new SyncError('format', `cannot decode ${url}: ${(e as Error).message}`);
  }
}

function parseJson(text: string, url: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new SyncError('format', `${url} is not JSON`);
  }
}

/** Envelopes validated as a whole; the records inside are validated one by one. */
const SnapshotEnvelope = Snapshot.extend({ records: z.array(z.unknown()) });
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

type Plan =
  | { kind: 'up-to-date' }
  | { kind: 'delta'; deltas: ParsedDelta[] }
  | { kind: 'full'; records: SnapshotRecord[] };

export async function syncOnce(deps: SyncDeps): Promise<SyncResult> {
  const { db, fetch: fetchFn } = deps;
  const now = deps.now?.() ?? new Date();
  const warn = deps.warn ?? ((m: string) => console.warn(`[foodish] ${m}`));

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

  // Listings.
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
      const env = SnapshotEnvelope.safeParse(
        parseJson(await downloadVerified(fetchFn, url, sha256), url),
      );
      if (!env.success) throw new SyncError('format', `invalid snapshot ${url}`);
      if (env.data.version !== target) {
        throw new SyncError('format', `snapshot ${url} does not match the manifest version`);
      }
      const parsed = parseRecords(env.data.records);
      skipped = parsed.skipped;
      plan = { kind: 'full', records: parsed.records };
    }
  }
  if (skipped > 0) warn(`sync skipped ${skipped} invalid record(s)`);

  // Write everything in one transaction: all of it lands, or none of it.
  const tx = db.transaction(['listings', 'meta'], 'readwrite');
  const listings = tx.objectStore('listings');
  const meta = tx.objectStore('meta');
  const writes: Promise<unknown>[] = [];
  const putMeta = <K extends MetaKey>(key: K, value: MetaValues[K]) =>
    writes.push(meta.put(value, key));

  if (plan.kind === 'full') {
    writes.push(listings.clear());
    for (const r of plan.records) writes.push(listings.put(r));
  } else if (plan.kind === 'delta') {
    for (const d of plan.deltas) {
      for (const key of d.removes) writes.push(listings.delete(key));
      for (const r of d.upserts) writes.push(listings.put(r));
    }
  }
  putMeta('snapshotVersion', target);
  putMeta('lastSyncAt', now.toISOString());
  putMeta('salt', { dailySalt: manifest.dailySalt, saltDay: manifest.saltDay });
  if (rules) putMeta('rules', rules);
  await Promise.all([...writes, tx.done]);

  return { kind: plan.kind, snapshotVersion: target, skipped, rulesUpdated: rules !== null };
}
