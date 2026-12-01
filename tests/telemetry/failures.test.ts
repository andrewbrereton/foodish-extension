import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { FAILURE_FIELDS, FailureReport } from '../../src/contract';
import {
  buildPayload,
  createFailureTelemetry,
  FAILURES_ENDPOINT,
  type FailureCounts,
  type FailureEvent,
  MAX_COUNT,
  MAX_REPORTS_PER_FLUSH,
  memoryStore,
} from '../../src/telemetry/failures';
import { REPORT_FAILURE_MESSAGE, reportFailure } from '../../src/telemetry/report';

const REPORT_KEYS = [
  'contractVersion',
  'count',
  'extVersion',
  'field',
  'pageType',
  'retailer',
  'rulesVersion',
];

function setup(
  opts: { fetch?: typeof fetch; rulesVersion?: string; canSend?: () => Promise<boolean> } = {},
) {
  const store = memoryStore();
  const fetchMock = vi.fn(opts.fetch ?? (async () => new Response(null, { status: 204 })));
  let rulesVersion = opts.rulesVersion ?? '2026-11-01';
  const telemetry = createFailureTelemetry({
    store,
    extVersion: '1.2.3',
    getRulesVersion: () => rulesVersion,
    fetch: fetchMock as unknown as typeof fetch,
    canSend: opts.canSend ?? (async () => true),
  });
  return {
    store,
    fetchMock,
    telemetry,
    setRulesVersion: (v: string) => {
      rulesVersion = v;
    },
  };
}

function sentBody(fetchMock: ReturnType<typeof vi.fn>, call = 0): unknown {
  const init = fetchMock.mock.calls[call]?.[1] as RequestInit;
  return JSON.parse(init.body as string);
}

const ingredients: FailureEvent = { retailer: 'coles', pageType: 'product', field: 'ingredients' };

describe('failure telemetry aggregation', () => {
  it('counts repeated failures under one key', async () => {
    const { telemetry, store } = setup();
    await Promise.all([
      telemetry.record(ingredients),
      telemetry.record(ingredients),
      telemetry.record(ingredients),
      telemetry.record({ retailer: 'woolworths', pageType: 'list', field: 'listTile' }),
    ]);
    const counts = await store.load();
    expect(Object.keys(counts).sort()).toEqual([
      'coles|product|ingredients|2026-11-01|1.2.3',
      'woolworths|list|listTile|2026-11-01|1.2.3',
    ]);
    expect(counts['coles|product|ingredients|2026-11-01|1.2.3']?.count).toBe(3);
    expect(counts['woolworths|list|listTile|2026-11-01|1.2.3']?.count).toBe(1);
  });

  it('keys by rules version', async () => {
    const { telemetry, store, setRulesVersion } = setup();
    await telemetry.record(ingredients);
    setRulesVersion('2026-11-02');
    await telemetry.record(ingredients);
    const counts = await store.load();
    expect(Object.values(counts).map((r) => [r.rulesVersion, r.count])).toEqual([
      ['2026-11-01', 1],
      ['2026-11-02', 1],
    ]);
  });

  it('ignores invalid events and extra fields', async () => {
    const { telemetry, store } = setup();
    await telemetry.record({ retailer: 'aldi', pageType: 'product', field: 'ingredients' });
    await telemetry.record({ retailer: 'coles', pageType: 'search', field: 'ingredients' });
    await telemetry.record({ retailer: 'coles', pageType: 'product', field: 'url' });
    await telemetry.record({ ...ingredients, url: 'https://www.coles.com.au/product/x-123' });
    await telemetry.record(null);
    expect(await store.load()).toEqual({});
  });

  it('caps a count at the schema maximum', async () => {
    const { telemetry, store, fetchMock } = setup();
    const key = 'coles|product|ingredients|2026-11-01|1.2.3';
    const seeded = {
      [key]: {
        contractVersion: 1,
        ...ingredients,
        rulesVersion: '2026-11-01',
        extVersion: '1.2.3',
        count: MAX_COUNT,
      },
    } satisfies FailureCounts;
    await store.save(seeded);
    await telemetry.record(ingredients);
    expect((await store.load())[key]?.count).toBe(MAX_COUNT);
    await telemetry.flush();
    expect(sentBody(fetchMock)).toEqual([seeded[key]]);
  });
});

describe('failure telemetry flush', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('POSTs an array that strictly matches FailureReport, with no extra fields', async () => {
    const { telemetry, fetchMock } = setup();
    await telemetry.record(ingredients);
    await telemetry.record(ingredients);
    await telemetry.record({ retailer: 'woolworths', pageType: 'cart', field: 'cartLine' });
    await telemetry.flush();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(FAILURES_ENDPOINT);
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('omit');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' });

    const body = sentBody(fetchMock);
    expect(Array.isArray(body)).toBe(true);
    expect(body).toEqual([
      {
        contractVersion: 1,
        retailer: 'coles',
        pageType: 'product',
        field: 'ingredients',
        rulesVersion: '2026-11-01',
        extVersion: '1.2.3',
        count: 2,
      },
      {
        contractVersion: 1,
        retailer: 'woolworths',
        pageType: 'cart',
        field: 'cartLine',
        rulesVersion: '2026-11-01',
        extVersion: '1.2.3',
        count: 1,
      },
    ]);
    for (const report of body as unknown[]) {
      expect(Object.keys(report as object).sort()).toEqual(REPORT_KEYS);
      expect(FailureReport.parse(report)).toEqual(report);
    }
  });

  it('clears the counts after a flush', async () => {
    const { telemetry, store, fetchMock } = setup();
    await telemetry.record(ingredients);
    await telemetry.flush();
    expect(await store.load()).toEqual({});
    await telemetry.flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await telemetry.record(ingredients);
    await telemetry.flush();
    expect(sentBody(fetchMock, 1)).toEqual([expect.objectContaining({ count: 1 })]);
  });

  it('sends nothing when there are no counts', async () => {
    const { telemetry, fetchMock } = setup();
    await telemetry.flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('drops the counts on network failure (no retry backlog)', async () => {
    const { telemetry, store, fetchMock } = setup({
      fetch: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    await telemetry.record(ingredients);
    await expect(telemetry.flush()).resolves.toBeUndefined();
    expect(await store.load()).toEqual({});

    await telemetry.record({ retailer: 'coles', pageType: 'list', field: 'listTile' });
    await telemetry.flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentBody(fetchMock, 1)).toEqual([expect.objectContaining({ field: 'listTile' })]);
  });

  it(`caps a flush at ${MAX_REPORTS_PER_FLUSH} reports and drops the rest`, async () => {
    const { telemetry, store, fetchMock } = setup();
    // 2 retailers x 3 page types x 13 fields = 78 keys per rules version; use two versions.
    for (const rulesVersion of ['2026-11-01.1', '2026-11-01.2']) {
      for (const retailer of ['coles', 'woolworths'] as const) {
        for (const pageType of ['product', 'list', 'cart'] as const) {
          for (const field of FAILURE_FIELDS) {
            const counts = await store.load();
            const report = {
              contractVersion: 1,
              retailer,
              pageType,
              field,
              rulesVersion,
              extVersion: '1.2.3',
              count: rulesVersion === '2026-11-01.2' ? 5 : 1,
            };
            counts[`${retailer}|${pageType}|${field}|${rulesVersion}|1.2.3`] = report;
            await store.save(counts);
          }
        }
      }
    }
    expect(Object.keys(await store.load())).toHaveLength(156);

    await telemetry.flush();
    const body = sentBody(fetchMock) as FailureReport[];
    expect(body).toHaveLength(MAX_REPORTS_PER_FLUSH);
    // Highest counts are kept first.
    expect(body.filter((r) => r.rulesVersion === '2026-11-01.2')).toHaveLength(78);
    expect(await store.load()).toEqual({});
  });
});

describe('failure telemetry consent', () => {
  it('does not count failures without consent', async () => {
    const { telemetry, store } = setup({ canSend: async () => false });
    await telemetry.record(ingredients);
    expect(await store.load()).toEqual({});
  });

  it('drops collected counts unsent when consent is withdrawn before the flush', async () => {
    let consent = true;
    const { telemetry, store, fetchMock } = setup({ canSend: async () => consent });
    await telemetry.record(ingredients);
    consent = false;
    await telemetry.flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await store.load()).toEqual({});
  });

  it('sends when consent is given', async () => {
    const { telemetry, fetchMock } = setup({ canSend: async () => true });
    await telemetry.record(ingredients);
    await telemetry.flush();
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe('buildPayload', () => {
  it('drops stored entries that do not strictly match FailureReport', () => {
    const good = {
      contractVersion: 1,
      retailer: 'coles',
      pageType: 'product',
      field: 'gtin',
      rulesVersion: '2026-11-01.1',
      extVersion: '1.0.0',
      count: 4,
    } as const;
    const counts = {
      a: good,
      b: { ...good, url: 'https://www.coles.com.au/product/x' },
      c: { ...good, token: 'abcdefghijklmnopqrstuvwxyz' },
      d: { ...good, count: 0 },
    } as unknown as FailureCounts;
    expect(buildPayload(counts)).toEqual([good]);
  });
});

describe('reportFailure', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends only the type, retailer, page type and field', async () => {
    const sendMessage = vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockResolvedValue(undefined);
    await reportFailure({
      ...ingredients,
      // Extra properties from a sloppy caller must not be forwarded.
      ...({ url: 'https://www.coles.com.au/product/x' } as object),
    });
    expect(sendMessage).toHaveBeenCalledWith({
      type: REPORT_FAILURE_MESSAGE,
      retailer: 'coles',
      pageType: 'product',
      field: 'ingredients',
    });
  });

  it('never throws', async () => {
    vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockRejectedValue(
      new Error('Receiving end does not exist'),
    );
    await expect(reportFailure(ingredients)).resolves.toBeUndefined();
  });
});
