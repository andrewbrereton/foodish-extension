import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { ContributorToken as ContributorTokenSchema } from '@/src/contract';
import {
  clearInstallId,
  createContributorToken,
  deriveToken,
  fromBase64,
  generateInstallId,
  getContributorToken,
  INSTALL_ID_STORAGE_KEY,
  type InstallIdStore,
  toBase64Url,
} from './token';

function memoryStore(initial: string | null = null) {
  let value = initial;
  const calls = { get: 0, set: 0, remove: 0 };
  const store: InstallIdStore = {
    async get() {
      calls.get++;
      return value;
    },
    async set(v) {
      calls.set++;
      value = v;
    },
    async remove() {
      calls.remove++;
      value = null;
    },
  };
  return { store, calls, peek: () => value };
}

const b64 = (s: string) => btoa(s);
const DAY1 = { saltDay: '2026-11-30', dailySalt: b64('salt-for-day-one-0123456789abcdef') };
const DAY2 = { saltDay: '2026-12-01', dailySalt: b64('salt-for-day-two-0123456789abcdef') };

/** Every encoding of the install ID an output could plausibly leak. */
function encodingsOf(installId: string): string[] {
  const raw = fromBase64(installId.replace(/-/g, '+').replace(/_/g, '/'));
  const hex = [...raw].map((b) => b.toString(16).padStart(2, '0')).join('');
  return [installId, btoa(String.fromCharCode(...raw)).replace(/=+$/, ''), hex];
}

describe('pure functions', () => {
  it('matches the RFC 4231 HMAC-SHA-256 vector (test case 2)', async () => {
    const expectedHex = '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843';
    const expected = toBase64Url(
      new Uint8Array(expectedHex.match(/../g)?.map((h) => Number.parseInt(h, 16)) ?? []),
    );
    expect(await deriveToken('what do ya want for nothing?', b64('Jefe'))).toBe(expected);
  });

  it('encodes base64url without padding', () => {
    expect(toBase64Url(new Uint8Array([0xfb, 0xff, 0xfe]))).toBe('-__-');
    expect(toBase64Url(new Uint8Array([0x61]))).toBe('YQ');
  });

  it('generates 256-bit install IDs that differ each time', () => {
    const a = generateInstallId();
    const b = generateInstallId();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });

  it('is deterministic for the same install ID and salt', async () => {
    const id = generateInstallId();
    expect(await deriveToken(id, DAY1.dailySalt)).toBe(await deriveToken(id, DAY1.dailySalt));
  });

  it('gives a different token for a different salt', async () => {
    const id = generateInstallId();
    expect(await deriveToken(id, DAY1.dailySalt)).not.toBe(await deriveToken(id, DAY2.dailySalt));
  });

  it('produces a token the contract accepts (43 chars)', async () => {
    const token = await deriveToken(generateInstallId(), DAY1.dailySalt);
    expect(token).toHaveLength(43);
    expect(ContributorTokenSchema.parse(token)).toBe(token);
  });

  it('rejects an empty or invalid salt', async () => {
    await expect(deriveToken('id', '')).rejects.toThrow();
    await expect(deriveToken('id', '!!not base64!!')).rejects.toThrow();
  });
});

describe('createContributorToken', () => {
  it('returns the same token for the same salt', async () => {
    const { store } = memoryStore();
    const t = createContributorToken(store);
    expect(await t.getToken(DAY1)).toBe(await t.getToken(DAY1));
  });

  it('gives unlinkable tokens across salts', async () => {
    const { store } = memoryStore();
    const t = createContributorToken(store);
    const a = await t.getToken(DAY1);
    const b = await t.getToken(DAY2);
    expect(a).not.toBe(b);
    // Back to day 1 gives the day-1 token again (cache replaced, not corrupted).
    expect(await t.getToken(DAY1)).toBe(a);
  });

  it('never includes the install ID in any output', async () => {
    const { store, peek } = memoryStore();
    const t = createContributorToken(store);
    const outputs = [await t.getToken(DAY1), await t.getToken(DAY2)];
    const id = peek();
    expect(id).not.toBeNull();
    for (const out of outputs) {
      for (const enc of encodingsOf(id as string)) expect(out).not.toContain(enc);
    }
  });

  it('generates the install ID once, even under concurrent calls', async () => {
    const { store, calls } = memoryStore();
    const t = createContributorToken(store);
    const tokens = await Promise.all([t.getToken(DAY1), t.getToken(DAY1), t.getToken(DAY2)]);
    await t.getToken(DAY2);
    expect(calls.set).toBe(1);
    expect(tokens[0]).toBe(tokens[1]);
  });

  it('reuses an install ID already in storage', async () => {
    const id = generateInstallId();
    const { store, calls } = memoryStore(id);
    const t = createContributorToken(store);
    expect(await t.getToken(DAY1)).toBe(await deriveToken(id, DAY1.dailySalt));
    expect(calls.set).toBe(0);
  });

  it('caches per salt day in memory', async () => {
    const { store, calls } = memoryStore();
    const t = createContributorToken(store);
    await t.getToken(DAY1);
    const reads = calls.get;
    await t.getToken(DAY1);
    expect(calls.get).toBe(reads);
  });

  it('makes a new install ID, and so a new token, after clearInstallId()', async () => {
    const { store, calls, peek } = memoryStore();
    const t = createContributorToken(store);
    const before = await t.getToken(DAY1);
    const oldId = peek();
    await t.clearInstallId();
    expect(peek()).toBeNull();
    expect(calls.remove).toBe(1);
    const after = await t.getToken(DAY1);
    expect(peek()).not.toBe(oldId);
    expect(after).not.toBe(before);
  });

  it('does not cache an old-ID token derived while clearInstallId() runs', async () => {
    const { store } = memoryStore();
    const t = createContributorToken(store);
    const before = await t.getToken(DAY1);
    await Promise.all([t.clearInstallId(), t.getToken(DAY1)]);
    expect(await t.getToken(DAY1)).not.toBe(before);
  });
});

describe('default instance (WXT storage)', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('stores the install ID under the namespaced key in storage.local', async () => {
    const token = await getContributorToken(DAY1);
    const key = INSTALL_ID_STORAGE_KEY.replace(/^local:/, '');
    const stored = (await fakeBrowser.storage.local.get(key))[key] as string;
    expect(stored).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(token).toBe(await deriveToken(stored, DAY1.dailySalt));

    await clearInstallId();
    expect((await fakeBrowser.storage.local.get(key))[key]).toBeUndefined();
  });
});

describe('reset from another context', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('drops the cached token when the install ID is removed from storage elsewhere', async () => {
    // A fresh module, so its storage watcher is registered after fakeBrowser.reset().
    vi.resetModules();
    const { getContributorToken } = await import('./token');
    const before = await getContributorToken(DAY1);
    // The popup removes the ID directly; this context only sees the storage change.
    await fakeBrowser.storage.local.remove(INSTALL_ID_STORAGE_KEY.replace(/^local:/, ''));
    await new Promise((r) => setTimeout(r, 0));
    expect(await getContributorToken(DAY1)).not.toBe(before);
  });
});
