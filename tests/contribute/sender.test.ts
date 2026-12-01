import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  Confirmation,
  Contribution,
  contentHash,
  type ExtractedProduct,
  type SnapshotRecord,
} from '../../src/contract';
import {
  PAUSED_STORAGE_KEY,
  SENT_STORAGE_KEY,
  SYNC_REQUESTED_STORAGE_KEY,
  setupContribution,
  storageState,
} from '../../src/contribute/background';
import { CONTRIBUTE_MESSAGE, offerProduct } from '../../src/contribute/messages';
import {
  CONFIRM_ENDPOINT,
  CONTRIBUTE_ENDPOINT,
  createSender,
  DEFAULT_PAUSE_MS,
  decide,
  MAX_PAUSE_MS,
  retryAfterMs,
  SEND_TIMEOUT_MS,
  type SenderDeps,
  type SenderState,
  type SentLog,
  SYNC_REQUEST_INTERVAL_MS,
} from '../../src/contribute/sender';
import { setContributeEnabled } from '../../src/contribute/settings';
import { openFoodishDb, setMeta } from '../../src/store/db';
import { record as snapshotRecord } from '../store/fixtures';

const SALT = { saltDay: '2026-12-01', dailySalt: btoa('salt-for-day-one-0123456789abcdef') };
const SALT2 = { saltDay: '2026-12-02', dailySalt: btoa('salt-for-day-two-0123456789abcdef') };
const TOKEN = 'tok_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdef';
const RULES = '2026-11-30';

function product(overrides: Partial<ExtractedProduct> = {}): ExtractedProduct {
  const r = snapshotRecord(2); // coles:100002
  return {
    retailer: 'coles',
    retailerSku: '100002',
    gtin: r.gtin ?? undefined,
    name: r.name,
    brand: r.brand,
    packSize: r.packSize,
    servingSize: r.servingSize,
    ingredientsRaw: r.ingredientsRaw,
    ingredientsIsImage: false,
    allergens: r.allergens,
    nutrition: r.nutrition,
    hsr: r.hsr,
    categoryPath: r.categoryPath,
    extractedAt: '2026-12-01T01:02:03.000Z',
    ...overrides,
  };
}

function memoryState(): SenderState & {
  sent: SentLog | null;
  paused: number | null;
  syncRequestedAt: number | null;
} {
  const s = {
    sent: null as SentLog | null,
    paused: null as number | null,
    syncRequestedAt: null as number | null,
    getSent: async () => s.sent,
    setSent: async (log: SentLog) => {
      s.sent = log;
    },
    getPausedUntil: async () => s.paused,
    setPausedUntil: async (ms: number | null) => {
      s.paused = ms;
    },
    getSyncRequestedAt: async () => s.syncRequestedAt,
    setSyncRequestedAt: async (ms: number) => {
      s.syncRequestedAt = ms;
    },
  };
  return s;
}

function setup(over: Partial<SenderDeps> & { record?: SnapshotRecord | null; at?: string } = {}) {
  const state = memoryState();
  // 10:00 AEST on SALT's day unless `at` says otherwise.
  let clock = Date.parse(over.at ?? '2026-12-01T00:00:00Z');
  const fetchMock = vi.fn(
    over.fetch ??
      (async (_u: RequestInfo | URL, _i?: RequestInit) => new Response(null, { status: 204 })),
  );
  const sender = createSender({
    isEnabled: async () => true,
    getSalt: async () => SALT,
    findRecord: async () => over.record ?? null,
    getToken: async () => TOKEN,
    state,
    extVersion: '1.2.3',
    now: () => clock,
    ...over,
    fetch: fetchMock as unknown as typeof fetch,
  });
  return {
    sender,
    state,
    fetchMock,
    tick: (ms: number) => {
      clock += ms;
    },
    setClock: (iso: string) => {
      clock = Date.parse(iso);
    },
    call: (i = 0) => {
      const [url, init] = fetchMock.mock.calls[i] as [string, RequestInit];
      return { url, init, body: JSON.parse(init.body as string) as unknown };
    },
  };
}

async function recordFor(p: ExtractedProduct, over: Partial<SnapshotRecord>) {
  return snapshotRecord(2, { contentHash: await contentHash(p), ...over });
}

describe('decide', () => {
  const r = snapshotRecord(2);
  it.each([
    ['not in the snapshot', null, r.contentHash, { kind: 'contribute' }],
    ['same hash, confirmed', r, r.contentHash, { kind: 'none' }],
    ['same hash, unconfirmed', { ...r, status: 'unconfirmed' }, r.contentHash, { kind: 'none' }],
    [
      'same hash, pending',
      { ...r, status: 'pending' },
      r.contentHash,
      { kind: 'confirm', versionId: r.versionId },
    ],
    ['different hash, confirmed', r, 'f'.repeat(64), { kind: 'contribute' }],
    [
      'different hash, pending',
      { ...r, status: 'pending' },
      'f'.repeat(64),
      { kind: 'contribute' },
    ],
  ] as const)('%s', (_name, rec, hash, expected) => {
    expect(decide(rec as SnapshotRecord | null, hash)).toEqual(expected);
  });
});

describe('createSender: decision branches', () => {
  it('sends a strict Contribution when the listing is not in the snapshot', async () => {
    const p = product();
    const t = setup({ record: null });
    expect(await t.sender.offer(p, RULES)).toBe('sent');
    expect(t.fetchMock).toHaveBeenCalledTimes(1);
    const { url, body } = t.call();
    expect(url).toBe(CONTRIBUTE_ENDPOINT);
    const parsed = Contribution.parse(body); // strict: no extra keys anywhere
    expect(parsed).toEqual({
      contractVersion: 1,
      token: TOKEN,
      product: p,
      contentHash: await contentHash(p),
      extVersion: '1.2.3',
      rulesVersion: RULES,
    });
  });

  it('sends a Contribution when the hash differs (confirmed or pending)', async () => {
    for (const status of ['confirmed', 'pending', 'unconfirmed'] as const) {
      const t = setup({ record: snapshotRecord(2, { status }) });
      expect(await t.sender.offer(product(), RULES)).toBe('sent');
      expect(t.call().url).toBe(CONTRIBUTE_ENDPOINT);
      Contribution.parse(t.call().body);
    }
  });

  it('sends nothing when the hash matches a confirmed or unconfirmed version', async () => {
    const p = product();
    for (const status of ['confirmed', 'unconfirmed'] as const) {
      const t = setup({ record: await recordFor(p, { status }) });
      expect(await t.sender.offer(p, RULES)).toBe('unchanged');
      expect(t.fetchMock).not.toHaveBeenCalled();
    }
  });

  it('sends a strict Confirmation(match) when the hash matches a pending version', async () => {
    const p = product();
    const t = setup({ record: await recordFor(p, { status: 'pending', versionId: 'ver_42' }) });
    expect(await t.sender.offer(p, RULES)).toBe('sent');
    const { url, body } = t.call();
    expect(url).toBe(CONFIRM_ENDPOINT);
    expect(Confirmation.parse(body)).toEqual({
      contractVersion: 1,
      token: TOKEN,
      versionId: 'ver_42',
      contentHash: await contentHash(p),
      verdict: 'match',
    });
  });

  it('sends the image-only flag with the contribution', async () => {
    const p = product({ ingredientsRaw: null, ingredientsIsImage: true });
    const t = setup();
    expect(await t.sender.offer(p, RULES)).toBe('sent');
    const body = Contribution.parse(t.call().body);
    expect(body.product.ingredientsIsImage).toBe(true);
    expect(body.product.ingredientsRaw).toBeNull();
    // Not hashed: the same hash as "no ingredients".
    expect(body.contentHash).toBe(await contentHash(product({ ingredientsRaw: null })));
  });
});

describe('createSender: request', () => {
  it('omits credentials and referrer, has a 10 s timeout, and sends only the payload', async () => {
    const t = setup();
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    await t.sender.offer(product(), RULES);
    expect(timeout).toHaveBeenCalledWith(SEND_TIMEOUT_MS);
    timeout.mockRestore();
    const { init } = t.call();
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('omit');
    expect(init.referrerPolicy).toBe('no-referrer');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(Object.keys(init).sort()).toEqual(
      ['body', 'cache', 'credentials', 'headers', 'method', 'referrerPolicy', 'signal'].sort(),
    );
    expect(init.body as string).not.toMatch(/https?:|coles\.com\.au|woolworths/);
  });

  it('never sends a payload that fails the strict contract', async () => {
    const t = setup();
    const bad = { ...product(), url: 'https://www.coles.com.au/x' } as ExtractedProduct;
    expect(await t.sender.offer(bad, RULES)).toBe('invalid');
    expect(t.fetchMock).not.toHaveBeenCalled();
  });

  it('drops a network failure without retrying, and the next view tries again', async () => {
    let fail = true;
    const t = setup({
      fetch: async () => {
        if (fail) throw new TypeError('network down');
        return new Response(null, { status: 204 });
      },
    });
    expect(await t.sender.offer(product(), RULES)).toBe('failed');
    expect(t.fetchMock).toHaveBeenCalledTimes(1);
    fail = false;
    expect(await t.sender.offer(product(), RULES)).toBe('sent');
    expect(t.fetchMock).toHaveBeenCalledTimes(2);
  });

  it('leaves a 5xx for the next view but remembers a 4xx rejection', async () => {
    let status = 503;
    const t = setup({ fetch: async () => new Response(null, { status }) });
    expect(await t.sender.offer(product(), RULES)).toBe('failed');
    status = 400;
    expect(await t.sender.offer(product(), RULES)).toBe('rejected');
    expect(await t.sender.offer(product(), RULES)).toBe('duplicate');
    expect(t.fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('createSender: gates', () => {
  it('makes no fetch at all, and no lookup, when contribution is off', async () => {
    const findRecord = vi.fn(async () => null);
    const getSalt = vi.fn(async () => SALT);
    const t = setup({ isEnabled: async () => false, findRecord, getSalt });
    expect(await t.sender.offer(product(), RULES)).toBe('disabled');
    expect(t.fetchMock).not.toHaveBeenCalled();
    expect(findRecord).not.toHaveBeenCalled();
    expect(getSalt).not.toHaveBeenCalled();
  });

  it('skips when there is no manifest (no salt) yet', async () => {
    const t = setup({ getSalt: async () => null });
    expect(await t.sender.offer(product(), RULES)).toBe('no-manifest');
    expect(t.fetchMock).not.toHaveBeenCalled();
  });
});

describe('createSender: saltDay must be today (AEST)', () => {
  // SALT.saltDay is 2026-12-01. AEST is UTC+10 all year (Australia/Brisbane), so 03:00 AEST
  // on 2 Dec is 2026-12-01T17:00Z, even while Sydney is on daylight time (UTC+11).
  const stale = (at: string) => {
    const requestSync = vi.fn();
    const t = setup({ at, requestSync });
    return { ...t, requestSync };
  };

  it('sends while the saltDay is today, including just before AEST midnight', async () => {
    for (const at of ['2026-11-30T14:00:00Z', '2026-12-01T13:59:59Z']) {
      const t = stale(at);
      expect(await t.sender.offer(product(), RULES)).toBe('sent');
      expect(t.requestSync).not.toHaveBeenCalled();
    }
  });

  it('after AEST midnight and before 03:00: skips silently, without asking for a sync', async () => {
    for (const at of ['2026-12-01T14:00:00Z', '2026-12-01T16:59:59Z']) {
      const t = stale(at);
      expect(await t.sender.offer(product(), RULES)).toBe('stale-manifest');
      expect(t.fetchMock).not.toHaveBeenCalled();
      expect(t.requestSync).not.toHaveBeenCalled();
      expect(t.state.sent).toBeNull(); // nothing queued or remembered
      expect(t.state.syncRequestedAt).toBeNull();
    }
  });

  it('from 03:00 AEST: skips and asks for a sync, at most once an hour', async () => {
    const t = stale('2026-12-01T17:00:00Z');
    expect(await t.sender.offer(product(), RULES)).toBe('stale-manifest');
    expect(t.requestSync).toHaveBeenCalledTimes(1);
    t.tick(SYNC_REQUEST_INTERVAL_MS - 1);
    expect(await t.sender.offer(product({ retailerSku: '9' }), RULES)).toBe('stale-manifest');
    expect(t.requestSync).toHaveBeenCalledTimes(1);
    t.tick(1);
    expect(await t.sender.offer(product(), RULES)).toBe('stale-manifest');
    expect(t.requestSync).toHaveBeenCalledTimes(2);
    expect(t.fetchMock).not.toHaveBeenCalled();
    expect(t.state.sent).toBeNull();
  });

  it('a request time in the future (clock went back) does not block a sync request', async () => {
    const t = stale('2026-12-01T18:00:00Z');
    t.state.syncRequestedAt = Date.parse('2026-12-01T18:30:00Z');
    expect(await t.sender.offer(product(), RULES)).toBe('stale-manifest');
    expect(t.requestSync).toHaveBeenCalledTimes(1);
  });

  it('once the sync brings the new saltDay, sends again', async () => {
    let salt = SALT;
    const t = setup({ at: '2026-12-01T17:30:00Z', getSalt: async () => salt });
    expect(await t.sender.offer(product(), RULES)).toBe('stale-manifest');
    salt = SALT2;
    expect(await t.sender.offer(product(), RULES)).toBe('sent');
    expect(t.fetchMock).toHaveBeenCalledTimes(1);
  });

  it('a manifest from a later day (device clock behind) is not used either', async () => {
    const t = stale('2026-11-30T10:00:00Z'); // 20:00 AEST on 30 Nov
    expect(await t.sender.offer(product(), RULES)).toBe('stale-manifest');
    expect(t.fetchMock).not.toHaveBeenCalled();
    expect(t.requestSync).toHaveBeenCalledTimes(1);
  });

  // The day boundary is AEST (UTC+10) all year, as Manifest.saltDay is, not Sydney's local
  // time: Sydney is on AEDT (UTC+11) from 4 Oct 2026 and was until 5 Apr 2026.
  it.each([
    // 23:30 AEST 1 Dec = 00:30 AEDT 2 Dec in Sydney: still 1 Dec's salt.
    ['2026-12-01T13:30:00Z', '2026-12-01', 'sent', false],
    // 02:30 AEST 2 Dec = 03:30 AEDT: stale, but the new salt isn't due until 03:00 AEST.
    ['2026-12-01T16:30:00Z', '2026-12-01', 'stale-manifest', false],
    ['2026-12-01T17:00:00Z', '2026-12-01', 'stale-manifest', true],
    // Daylight time starts 02:00 AEST 4 Oct (16:00Z): the boundary doesn't move.
    ['2026-10-03T13:59:59Z', '2026-10-03', 'sent', false],
    ['2026-10-03T16:30:00Z', '2026-10-04', 'sent', false],
    // Daylight time ends 03:00 AEDT 5 Apr (16:00Z on 4 Apr).
    ['2026-04-04T15:30:00Z', '2026-04-04', 'stale-manifest', false],
    ['2026-04-04T15:30:00Z', '2026-04-05', 'sent', false],
    ['2026-04-04T17:00:00Z', '2026-04-04', 'stale-manifest', true],
  ] as const)(
    'at %s with saltDay %s → %s (sync requested: %s)',
    async (at, saltDay, outcome, sync) => {
      const requestSync = vi.fn();
      const t = setup({ at, requestSync, getSalt: async () => ({ ...SALT, saltDay }) });
      expect(await t.sender.offer(product(), RULES)).toBe(outcome);
      expect(t.fetchMock).toHaveBeenCalledTimes(outcome === 'sent' ? 1 : 0);
      expect(requestSync).toHaveBeenCalledTimes(sync ? 1 : 0);
    },
  );
});

describe('createSender: local dedupe', () => {
  it('sends the same listing and hash at most once per saltDay', async () => {
    let salt = SALT;
    const t = setup({ getSalt: async () => salt });
    expect(await t.sender.offer(product(), RULES)).toBe('sent');
    expect(await t.sender.offer(product({ extractedAt: '2026-12-01T05:00:00Z' }), RULES)).toBe(
      'duplicate',
    );
    expect(t.fetchMock).toHaveBeenCalledTimes(1);

    // A different hash for the same listing is new.
    const changed = product({ hsr: 4, packSize: { value: 300, unit: 'g' } });
    expect(await t.sender.offer(changed, RULES)).toBe('sent');
    expect(t.state.sent?.entries).toHaveLength(2);

    // Next saltDay: sent again, and the previous day's entries are pruned.
    salt = SALT2;
    t.setClock('2026-12-02T00:00:00Z');
    expect(await t.sender.offer(product(), RULES)).toBe('sent');
    expect(t.state.sent).toEqual({
      saltDay: SALT2.saltDay,
      entries: [`coles:100002|${await contentHash(product())}`],
    });
  });

  it("prunes an earlier saltDay's log even when nothing is sent", async () => {
    const p = product();
    const t = setup({ record: await recordFor(p, { status: 'confirmed' }) });
    t.state.sent = { saltDay: '2026-11-30', entries: ['coles:1|abc'] };
    expect(await t.sender.offer(p, RULES)).toBe('unchanged');
    expect(t.state.sent).toEqual({ saltDay: SALT.saltDay, entries: [] });
  });

  it('dedupes confirmations too, and concurrent offers send once', async () => {
    const p = product();
    const t = setup({ record: await recordFor(p, { status: 'pending' }) });
    const outcomes = await Promise.all([t.sender.offer(p, RULES), t.sender.offer(p, RULES)]);
    expect(outcomes.sort()).toEqual(['duplicate', 'sent']);
    expect(t.fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('createSender: 429', () => {
  it('pauses every send until Retry-After, then resumes', async () => {
    let status = 429;
    const t = setup({
      fetch: async () => new Response(null, { status, headers: { 'Retry-After': '120' } }),
    });
    expect(await t.sender.offer(product(), RULES)).toBe('rate-limited');
    expect(t.state.paused).toBe(Date.parse('2026-12-01T00:00:00Z') + 120_000);
    // Another product during the pause: nothing is sent.
    expect(await t.sender.offer(product({ retailerSku: '999' }), RULES)).toBe('paused');
    t.tick(119_000);
    expect(await t.sender.offer(product(), RULES)).toBe('paused');
    expect(t.fetchMock).toHaveBeenCalledTimes(1);
    t.tick(1_000);
    status = 204;
    expect(await t.sender.offer(product(), RULES)).toBe('sent');
    expect(t.fetchMock).toHaveBeenCalledTimes(2);
  });

  it('ignores a stored pause longer than the cap (e.g. the clock went back)', async () => {
    const t = setup();
    t.state.paused = Date.parse('2026-12-01T00:00:00Z') + MAX_PAUSE_MS + 60_000;
    expect(await t.sender.offer(product(), RULES)).toBe('sent');
  });

  it('parses Retry-After as seconds or an HTTP date, with a default and a cap', () => {
    const now = Date.parse('2026-12-01T00:00:00Z');
    expect(retryAfterMs('30', now)).toBe(30_000);
    expect(retryAfterMs('Tue, 01 Dec 2026 00:05:00 GMT', now)).toBe(300_000);
    expect(retryAfterMs(null, now)).toBe(DEFAULT_PAUSE_MS);
    expect(retryAfterMs('soon', now)).toBe(DEFAULT_PAUSE_MS);
    expect(retryAfterMs('0', now)).toBe(DEFAULT_PAUSE_MS);
    expect(retryAfterMs('9999999', now)).toBe(MAX_PAUSE_MS);
  });
});

describe('setupContribution (extension wiring)', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('persists the sent log and the pause in storage.local', async () => {
    await storageState.setSent({ saltDay: 'd', entries: ['a'] });
    await storageState.setPausedUntil(5);
    const all = await fakeBrowser.storage.local.get(null);
    expect(all[SENT_STORAGE_KEY.replace(/^local:/, '')]).toEqual({ saltDay: 'd', entries: ['a'] });
    expect(all[PAUSED_STORAGE_KEY.replace(/^local:/, '')]).toBe(5);
    await storageState.setPausedUntil(null);
    expect(await storageState.getPausedUntil()).toBeNull();
    await storageState.setSyncRequestedAt(7);
    expect(
      (await fakeBrowser.storage.local.get(null))[
        SYNC_REQUESTED_STORAGE_KEY.replace(/^local:/, '')
      ],
    ).toBe(7);
  });

  it('handles a content-script offer end to end, and nothing when contribution is off', async () => {
    const db = await openFoodishDb();
    await setMeta(db, 'salt', SALT);
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    const sender = setupContribution({
      fetch: fetchMock as unknown as typeof fetch,
      extVersion: '1.2.3',
      now: () => Date.parse('2026-12-01T00:00:00Z'),
    });
    const offer = vi.spyOn(sender, 'offer');

    // fake-browser's sendMessage passes an empty sender, so deliver as our content script would.
    const deliver = (message: unknown, id: string = fakeBrowser.runtime.id) =>
      fakeBrowser.runtime.onMessage.trigger(message, { id }, () => {});
    const send = vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockImplementation(async (m) => {
      await deliver(m);
    });
    await offerProduct(product(), RULES);
    expect(send).toHaveBeenCalledWith({
      type: CONTRIBUTE_MESSAGE,
      product: product(),
      rulesVersion: RULES,
    });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(CONTRIBUTE_ENDPOINT);
    expect(init.credentials).toBe('omit');
    Contribution.parse(JSON.parse(init.body as string));

    // Junk, and messages from anything but this extension, are ignored.
    await deliver({ type: CONTRIBUTE_MESSAGE, product: { x: 1 }, rulesVersion: RULES });
    await deliver({ type: CONTRIBUTE_MESSAGE, product: product(), rulesVersion: RULES }, 'other');
    expect(offer).toHaveBeenCalledTimes(1);

    await setContributeEnabled(false);
    await offerProduct(product({ retailerSku: '555' }), RULES);
    await vi.waitFor(() => expect(offer).toHaveBeenCalledTimes(2));
    expect(await offer.mock.results[1]?.value).toBe('disabled');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
