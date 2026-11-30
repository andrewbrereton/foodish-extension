/**
 * Contributor token: a daily-rotating pseudonym for contributions and confirmations.
 *
 *   token = base64url(HMAC-SHA-256(key = dailySalt, message = installId))
 *
 * The install ID is 32 random bytes generated once per install and kept in
 * browser.storage.local. It never leaves the device: only the token is sent. Because the
 * salt rotates daily, tokens from different days cannot be linked to each other without
 * the install ID.
 *
 * The pure functions below take no storage; createContributorToken() wraps them around a
 * small storage interface so that tests can use an in-memory fake.
 */
import { storage } from 'wxt/utils/storage';
import type { Manifest } from '@/src/contract';

/** Install ID length in bytes (256 bits). */
export const INSTALL_ID_BYTES = 32;

/** browser.storage.local key that holds the install ID. */
export const INSTALL_ID_STORAGE_KEY = 'local:foodish:contribute:installId';

/** Where the install ID lives. Implemented by WXT storage in the extension, a fake in tests. */
export interface InstallIdStore {
  get(): Promise<string | null>;
  set(value: string): Promise<void>;
  remove(): Promise<void>;
}

/** The manifest fields the token depends on. */
export type SaltSource = Pick<Manifest, 'dailySalt' | 'saltDay'>;

// ── Pure functions ───────────────────────────────────────────────────────────

/** Base64url without padding. */
export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Decodes standard base64 (as used for Manifest.dailySalt). Throws on invalid input. */
export function fromBase64(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** A fresh install ID: 32 random bytes, base64url without padding (43 characters). */
export function generateInstallId(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(INSTALL_ID_BYTES)));
}

/** base64url(HMAC-SHA-256(key = decoded dailySalt, message = UTF-8 installId)). */
export async function deriveToken(installId: string, dailySalt: string): Promise<string> {
  const salt = fromBase64(dailySalt);
  if (salt.length === 0) throw new Error('dailySalt is empty');
  const key = await crypto.subtle.importKey('raw', salt, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(installId));
  return toBase64Url(new Uint8Array(mac));
}

// ── Storage wrapper ──────────────────────────────────────────────────────────

export interface ContributorToken {
  /** The token for the manifest's salt. Creates the install ID on first use. */
  getToken(manifest: SaltSource): Promise<string>;
  /** Deletes the install ID and the cached token; the next getToken() makes a new ID. */
  clearInstallId(): Promise<void>;
  /** Drops the cached token, e.g. when another context (the popup) removed the install ID. */
  forgetCachedToken(): void;
}

export function createContributorToken(store: InstallIdStore): ContributorToken {
  // In memory only; never persisted.
  let cache: { saltDay: string; dailySalt: string; token: string } | null = null;
  let pendingId: Promise<string> | null = null;
  // Bumped by clearInstallId() so that a derivation in flight can't repopulate the cache.
  let generation = 0;

  function installId(): Promise<string> {
    pendingId ??= (async () => {
      const existing = await store.get();
      if (existing) return existing;
      const id = generateInstallId();
      await store.set(id);
      return id;
    })().finally(() => {
      pendingId = null;
    });
    return pendingId;
  }

  return {
    async getToken({ dailySalt, saltDay }) {
      if (cache && cache.saltDay === saltDay && cache.dailySalt === dailySalt) {
        return cache.token;
      }
      const gen = generation;
      const token = await deriveToken(await installId(), dailySalt);
      if (gen === generation) cache = { saltDay, dailySalt, token };
      return token;
    },
    async clearInstallId() {
      generation++;
      cache = null;
      await pendingId?.catch(() => {});
      await store.remove();
      // A getToken() that started during the removal may have read the old ID; don't let it cache.
      generation++;
      cache = null;
    },
    forgetCachedToken() {
      generation++;
      cache = null;
    },
  };
}

const installIdItem = storage.defineItem<string>(INSTALL_ID_STORAGE_KEY);

/** The extension's install ID store, in browser.storage.local. Not exported: the ID stays here. */
const wxtInstallIdStore: InstallIdStore = {
  get: () => installIdItem.getValue(),
  set: (value) => installIdItem.setValue(value),
  remove: () => installIdItem.removeValue(),
};

const defaultToken = createContributorToken(wxtInstallIdStore);

// "Reset contributor ID" runs in the popup, but the background holds its own cached token.
// When the ID is removed from any context, every context drops its cache.
installIdItem.watch((value) => {
  if (!value) defaultToken.forgetCachedToken();
});

/** The contributor token for this install and the manifest's current salt. */
export const getContributorToken = (manifest: SaltSource): Promise<string> =>
  defaultToken.getToken(manifest);

/** Forgets this install's contributor ID ("reset my contributor ID"). */
export const clearInstallId = (): Promise<void> => defaultToken.clearInstallId();
