/**
 * Compare-and-contribute (issue #17). For each complete product extraction a content script
 * offers, the background compares its contentHash with the local snapshot and sends at most
 * one payload:
 *
 *   in the snapshot, same hash, confirmed or unconfirmed → nothing
 *   in the snapshot, same hash, pending                  → Confirmation(match)
 *   in the snapshot, different hash                      → Contribution (the server counts
 *                                                          it as `differ` against a pending
 *                                                          version)
 *   not in the snapshot                                  → Contribution
 *
 * Only while contribution is on, and only once there is a manifest (the daily salt) whose
 * saltDay is today in AEST (issue #76). A stale manifest sends nothing and queues nothing; it
 * asks the background for a sync instead (from 03:00 AEST, when the new salt is published, and
 * at most once per SYNC_REQUEST_INTERVAL_MS). The same (listing, hash) is sent at most once
 * per saltDay. A 429 pauses all sends until its
 * Retry-After; any other failure is dropped (the next page view tries again). The request
 * carries the contract payload and nothing else: no cookies, no referrer, no URL.
 */
import {
  CONTRACT_VERSION,
  Confirmation,
  type Contribution,
  contentHash,
  type ExtractedProduct,
  listingKey,
  type SnapshotRecord,
  serializeContribution,
} from '@/src/contract';
import { aestDay } from '@/src/store/background';
import type { SaltSource } from './token';

export const CONTRIBUTE_ENDPOINT = 'https://api.foodish.fyi/v1/contribute';
export const CONFIRM_ENDPOINT = 'https://api.foodish.fyi/v1/confirm';

/** Request timeout. */
export const SEND_TIMEOUT_MS = 10_000;
/** Pause after a 429 without a usable Retry-After. */
export const DEFAULT_PAUSE_MS = 15 * 60 * 1000;
/** Longest pause a Retry-After can ask for. */
export const MAX_PAUSE_MS = 24 * 60 * 60 * 1000;
/** Most (listing, hash) pairs remembered per day; the oldest are forgotten first. */
export const MAX_SENT_PER_DAY = 5000;
/** AEST hour from which the day's manifest (and salt) is expected to be published. */
export const SALT_ROTATION_HOUR_AEST = 3;
/** Least time between two sync requests made because the manifest's saltDay is stale. */
export const SYNC_REQUEST_INTERVAL_MS = 60 * 60 * 1000;

/** Hour of the day (0 to 23) in AEST (UTC+10, no DST), the same clock as Manifest.saltDay. */
export function aestHour(ms: number): number {
  return new Date(ms + 10 * 60 * 60 * 1000).getUTCHours();
}

export type Decision =
  | { kind: 'none' }
  | { kind: 'confirm'; versionId: string }
  | { kind: 'contribute' };

/** The compare step, on its own. */
export function decide(record: SnapshotRecord | null, hash: string): Decision {
  if (record === null || record.contentHash !== hash) return { kind: 'contribute' };
  if (record.status === 'pending') return { kind: 'confirm', versionId: record.versionId };
  return { kind: 'none' };
}

/** What was sent today: `listingKey|hash` entries for one saltDay. */
export interface SentLog {
  saltDay: string;
  entries: string[];
}

/** Local state between page views (storage.local in the extension). */
export interface SenderState {
  getSent(): Promise<SentLog | null>;
  setSent(log: SentLog): Promise<void>;
  /** Epoch ms before which nothing is sent, or null. */
  getPausedUntil(): Promise<number | null>;
  setPausedUntil(ms: number | null): Promise<void>;
  /** Epoch ms of the last sync requested because of a stale saltDay, or null. */
  getSyncRequestedAt(): Promise<number | null>;
  setSyncRequestedAt(ms: number): Promise<void>;
}

export interface SenderDeps {
  isEnabled: () => Promise<boolean>;
  /** The current manifest's salt, or null before the first sync. */
  getSalt: () => Promise<SaltSource | null>;
  findRecord: (product: ExtractedProduct) => Promise<SnapshotRecord | null>;
  getToken: (salt: SaltSource) => Promise<string>;
  state: SenderState;
  fetch: typeof fetch;
  extVersion: string;
  /** Ask the background to sync (subject to its daily attempt limit). Fire and forget. */
  requestSync?: () => void;
  now?: () => number;
}

export type Outcome =
  | 'disabled'
  | 'no-manifest'
  | 'stale-manifest'
  | 'paused'
  | 'unchanged'
  | 'duplicate'
  | 'sent'
  | 'rejected'
  | 'rate-limited'
  | 'failed'
  | 'invalid';

/**
 * Milliseconds to pause for a Retry-After value: delta-seconds or an HTTP date. Missing or
 * unusable values give DEFAULT_PAUSE_MS; anything is capped at MAX_PAUSE_MS.
 */
export function retryAfterMs(header: string | null, now: number): number {
  let ms = Number.NaN;
  const value = header?.trim() ?? '';
  if (/^\d+$/.test(value)) ms = Number(value) * 1000;
  else if (value !== '') ms = Date.parse(value) - now;
  if (!Number.isFinite(ms) || ms <= 0) ms = DEFAULT_PAUSE_MS;
  return Math.min(ms, MAX_PAUSE_MS);
}

export function createSender(deps: SenderDeps) {
  const now = () => deps.now?.() ?? Date.now();

  // One offer at a time, so two quick views of the same product can't both send.
  let queue: Promise<unknown> = Promise.resolve();
  function serial<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  }

  async function wasSent(saltDay: string, entry: string): Promise<boolean> {
    const log = await deps.state.getSent();
    return log?.saltDay === saltDay && log.entries.includes(entry);
  }

  async function markSent(saltDay: string, entry: string): Promise<void> {
    const log = await deps.state.getSent();
    // A new saltDay drops the previous day's entries.
    const entries = log?.saltDay === saltDay ? log.entries.filter((e) => e !== entry) : [];
    entries.push(entry);
    await deps.state.setSent({ saltDay, entries: entries.slice(-MAX_SENT_PER_DAY) });
  }

  async function post(url: string, body: string): Promise<Response | null> {
    try {
      return await deps.fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
    } catch {
      return null; // network error or timeout
    }
  }

  /** Before the day's manifest is due nothing is requested; after it, at most hourly. */
  async function maybeRequestSync(): Promise<void> {
    if (!deps.requestSync || aestHour(now()) < SALT_ROTATION_HOUR_AEST) return;
    const last = await deps.state.getSyncRequestedAt();
    // A request in the future (the clock went back) doesn't block.
    if (last !== null && last <= now() && now() - last < SYNC_REQUEST_INTERVAL_MS) return;
    await deps.state.setSyncRequestedAt(now());
    deps.requestSync();
  }

  async function run(product: ExtractedProduct, rulesVersion: string): Promise<Outcome> {
    if (!(await deps.isEnabled())) return 'disabled';
    const salt = await deps.getSalt();
    if (!salt) return 'no-manifest';
    // A token from yesterday's salt would let one install count on two AEST days (and link
    // its contributions across them), so send nothing until the manifest is today's.
    if (salt.saltDay !== aestDay(new Date(now()))) {
      await maybeRequestSync();
      return 'stale-manifest';
    }
    // Forget an earlier saltDay's log as soon as the day changes, not only on the next send.
    const log = await deps.state.getSent();
    if (log && log.saltDay !== salt.saltDay)
      await deps.state.setSent({ saltDay: salt.saltDay, entries: [] });
    const pausedUntil = await deps.state.getPausedUntil();
    // A pause further out than MAX_PAUSE_MS (e.g. the clock went back) is ignored.
    if (pausedUntil !== null && now() < pausedUntil && pausedUntil - now() <= MAX_PAUSE_MS) {
      return 'paused';
    }

    const hash = await contentHash(product);
    const decision = decide(await deps.findRecord(product), hash);
    if (decision.kind === 'none') return 'unchanged';

    const entry = `${listingKey(product.retailer, product.retailerSku)}|${hash}`;
    if (await wasSent(salt.saltDay, entry)) return 'duplicate';

    const token = await deps.getToken(salt);
    let url: string;
    let body: string;
    try {
      if (decision.kind === 'confirm') {
        url = CONFIRM_ENDPOINT;
        const confirmation: Confirmation = {
          contractVersion: CONTRACT_VERSION,
          token,
          versionId: decision.versionId,
          contentHash: hash,
          verdict: 'match',
        };
        body = JSON.stringify(Confirmation.parse(confirmation));
      } else {
        url = CONTRIBUTE_ENDPOINT;
        const contribution: Contribution = {
          contractVersion: CONTRACT_VERSION,
          token,
          product,
          contentHash: hash,
          extVersion: deps.extVersion,
          rulesVersion,
        };
        body = serializeContribution(contribution);
      }
    } catch {
      return 'invalid'; // fails the strict contract or is too large: never sent
    }

    // Re-check right before sending: the user may have turned contribution off meanwhile.
    if (!(await deps.isEnabled())) return 'disabled';
    const res = await post(url, body);
    if (res === null) return 'failed';
    if (res.status === 429) {
      await deps.state.setPausedUntil(now() + retryAfterMs(res.headers.get('Retry-After'), now()));
      return 'rate-limited';
    }
    if (res.ok) {
      await markSent(salt.saltDay, entry);
      return 'sent';
    }
    // A 4xx other than 429 means the server won't take this payload; resending the same
    // bytes today would get the same answer. 5xx is left for the next view.
    if (res.status >= 400 && res.status < 500) {
      await markSent(salt.saltDay, entry);
      return 'rejected';
    }
    return 'failed';
  }

  /** Offer one complete extraction. Never rejects. */
  function offer(product: ExtractedProduct, rulesVersion: string): Promise<Outcome> {
    return serial(() => run(product, rulesVersion)).catch(() => 'failed' as const);
  }

  return { offer };
}

export type Sender = ReturnType<typeof createSender>;
