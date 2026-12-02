/** Synthetic manifest, snapshot and delta files plus a mock fetch for the store tests. */
import { gzipSync } from 'node:zlib';
import type { Manifest, SnapshotRecord } from '../../src/contract';

export const BASE = 'https://data.foodish.fyi';

/** A valid GTIN-13 built from a number (the check digit is computed). */
export function gtin13(n: number): string {
  const body = String(930000000000 + n);
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(body[i]) * (i % 2 === 0 ? 1 : 3);
  return body + ((10 - (sum % 10)) % 10);
}

export function hex64(n: number): string {
  return n.toString(16).padStart(64, '0');
}

export function record(n: number, overrides: Partial<SnapshotRecord> = {}): SnapshotRecord {
  return {
    key: `${n % 2 === 0 ? 'coles' : 'woolworths'}:${100000 + n}`,
    gtin: gtin13(n),
    contentHash: hex64(n),
    versionId: `v${n}`,
    status: 'confirmed',
    confirmedAt: '2026-11-01T00:00:00Z',
    name: `Synthetic product ${n} wholemeal crackers 250 g`,
    brand: 'Brand',
    packSize: { value: 250, unit: 'g' },
    servingSize: { value: 25, unit: 'g' },
    ingredientsRaw:
      'Wholemeal Wheat Flour (62%), Vegetable Oil (Sunflower), Sugar, Salt, Raising Agents (500, 450), Emulsifier (Soy Lecithin), Yeast, Barley Malt Extract.',
    ingredientsIsImage: false,
    allergens: { contains: ['Wheat', 'Soy', 'Barley'], mayContain: ['Sesame', 'Milk'] },
    nutrition: {
      basis: '100g',
      per100: {
        energyKj: 1950,
        proteinG: 10.2,
        fatTotalG: 15.1,
        fatSaturatedG: 2.1,
        carbohydrateG: 62.3,
        sugarsG: 3.4,
        dietaryFibreG: 8.1,
        sodiumMg: 520,
      },
      perServe: {
        energyKj: 488,
        proteinG: 2.6,
        fatTotalG: 3.8,
        fatSaturatedG: 0.5,
        carbohydrateG: 15.6,
        sugarsG: 0.9,
        dietaryFibreG: 2,
        sodiumMg: 130,
      },
    },
    hsr: 4,
    categoryPath: ['Pantry', 'Biscuits & Crackers', 'Crackers'],
    ...overrides,
  };
}

export function snapshotFile(version: number, records: unknown[]) {
  return { contractVersion: 1, version, generatedAt: '2026-11-30T00:00:00Z', records };
}

export function deltaFile(from: number, to: number, upserts: unknown[], removes: unknown[]) {
  return { contractVersion: 1, from, to, upserts, removes };
}

export const RULES = { rulesVersion: '2026-11-30', coles: {}, woolworths: {} };

export async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function textBytes(text: string, gzip = false): Uint8Array<ArrayBuffer> {
  const raw = new TextEncoder().encode(text);
  return gzip ? new Uint8Array(gzipSync(raw)) : raw;
}

export function jsonBytes(value: unknown, gzip = false): Uint8Array<ArrayBuffer> {
  return textBytes(JSON.stringify(value), gzip);
}

/** Serves a fixed set of URLs; anything else is a 404. Records every request. */
export function mockFetch(files: Map<string, Uint8Array>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchFn = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const body = files.get(url);
    if (!body) return new Response('not found', { status: 404 });
    return new Response(body.slice(), { status: 200 });
  };
  return { fetch: fetchFn as typeof fetch, calls, files };
}

export interface ServerSpec {
  /** `raw`, if given, is served as the snapshot's text instead of JSON.stringify(file). */
  snapshot: { version: number; file: unknown; gzip?: boolean; url?: string; raw?: string };
  deltas?: { from: number; to: number; file: unknown; gzip?: boolean; url?: string }[];
  rules?: unknown;
  salt?: { dailySalt: string; saltDay: string };
}

/**
 * Build a manifest and the files it names. `mutate` may edit the manifest (e.g. to corrupt
 * a checksum) after the real checksums are filled in.
 */
export async function buildServer(spec: ServerSpec, mutate?: (m: Manifest) => void) {
  const files = new Map<string, Uint8Array>();
  const add = async (url: string, value: unknown, gzip = false, raw?: string) => {
    const bytes = raw === undefined ? jsonBytes(value, gzip) : textBytes(raw, gzip);
    files.set(url, bytes);
    return { url, sha256: await sha256(bytes), bytes: bytes.byteLength };
  };

  const snap = await add(
    spec.snapshot.url ??
      `${BASE}/snapshot-${spec.snapshot.version}.json${spec.snapshot.gzip ? '.gz' : ''}`,
    spec.snapshot.file,
    spec.snapshot.gzip,
    spec.snapshot.raw,
  );
  const deltas = [];
  for (const d of spec.deltas ?? []) {
    const f = await add(
      d.url ?? `${BASE}/delta-${d.from}-${d.to}.json${d.gzip ? '.gz' : ''}`,
      d.file,
      d.gzip,
    );
    deltas.push({ from: d.from, to: d.to, url: f.url, sha256: f.sha256 });
  }
  const rules = await add(`${BASE}/extract-rules.json`, spec.rules ?? RULES);

  const manifest: Manifest = {
    contractVersion: 1,
    snapshot: {
      version: spec.snapshot.version,
      url: snap.url,
      sha256: snap.sha256,
      bytes: snap.bytes,
      records: 0,
    },
    deltas,
    dailySalt: spec.salt?.dailySalt ?? 'c2FsdC1mb3ItZGF5LW9uZQ==',
    saltDay: spec.salt?.saltDay ?? '2026-11-30',
    rules: { version: '2026-11-30', url: rules.url, sha256: rules.sha256 },
    generatedAt: '2026-11-30T00:00:00Z',
  };
  mutate?.(manifest);
  files.set(`${BASE}/manifest.json`, jsonBytes(manifest));
  return { manifest, ...mockFetch(files) };
}
