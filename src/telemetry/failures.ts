/**
 * Anonymous extraction-failure counts (issue #14).
 *
 * Content scripts report "field X failed on a <retailer> <pageType> page". The background
 * aggregates those into counts keyed by retailer|pageType|field|rulesVersion|extVersion
 * and POSTs them at most hourly, only while the user consents (see consent.ts). A report carries exactly the FailureReport fields from
 * src/contract: no URL, SKU, token, timestamp or anything else. A failed send is dropped,
 * not retried.
 */
import { z } from 'zod';
import { CONTRACT_VERSION, FAILURE_FIELDS, FailureReport, Retailer } from '@/src/contract';

export const FAILURES_ENDPOINT = 'https://api.foodish.fyi/v1/failures';

/** Most reports sent in one flush. Extras are dropped. */
export const MAX_REPORTS_PER_FLUSH = 100;

/** Highest count one report may carry (FailureReport.count's maximum). */
export const MAX_COUNT = 10_000;

/** What a content script sends: the only three facts it chooses. */
export const FailureEvent = z.strictObject({
  retailer: Retailer,
  pageType: z.enum(['product', 'list', 'cart']),
  field: z.enum(FAILURE_FIELDS),
});
export type FailureEvent = z.infer<typeof FailureEvent>;

/** Aggregated counts, keyed by failureKey(). Each value is a complete FailureReport. */
export type FailureCounts = Record<string, FailureReport>;

/** Where counts live between flushes (storage.session in the extension). */
export interface CountStore {
  load(): Promise<FailureCounts>;
  save(counts: FailureCounts): Promise<void>;
}

export interface FailureTelemetryDeps {
  store: CountStore;
  extVersion: string;
  /** Version label of the extract rules currently in use. */
  getRulesVersion: () => string | Promise<string>;
  fetch: typeof fetch;
  /** Whether the user currently consents to sending failure counts (consent.ts). */
  canSend: () => Promise<boolean>;
}

export function failureKey(r: Omit<FailureReport, 'contractVersion' | 'count'>): string {
  return [r.retailer, r.pageType, r.field, r.rulesVersion, r.extVersion].join('|');
}

/**
 * Turn stored counts into the request body: only entries that strictly match FailureReport
 * (anything else is dropped), the highest counts first, at most MAX_REPORTS_PER_FLUSH.
 */
export function buildPayload(counts: FailureCounts): FailureReport[] {
  const reports: FailureReport[] = [];
  for (const value of Object.values(counts)) {
    const parsed = FailureReport.safeParse(value);
    if (parsed.success) reports.push(parsed.data);
  }
  reports.sort((a, b) => b.count - a.count);
  return reports.slice(0, MAX_REPORTS_PER_FLUSH);
}

export function createFailureTelemetry(deps: FailureTelemetryDeps) {
  // Serialise every read-modify-write so concurrent reports and flushes don't lose counts.
  let queue: Promise<unknown> = Promise.resolve();
  function serial<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  }

  /** Count one failure. Invalid events, and events without consent, are ignored. */
  function record(event: unknown): Promise<void> {
    const parsed = FailureEvent.safeParse(event);
    if (!parsed.success) return Promise.resolve();
    const { retailer, pageType, field } = parsed.data;
    return serial(async () => {
      if (!(await deps.canSend())) return;
      const report: FailureReport = {
        contractVersion: CONTRACT_VERSION,
        retailer,
        pageType,
        field,
        rulesVersion: await deps.getRulesVersion(),
        extVersion: deps.extVersion,
        count: 1,
      };
      const counts = await deps.store.load();
      const key = failureKey(report);
      const existing = counts[key];
      report.count = Math.min((existing?.count ?? 0) + 1, MAX_COUNT);
      counts[key] = report;
      await deps.store.save(counts);
    });
  }

  /**
   * Send the counts collected since the last flush and clear them. The counts are cleared
   * before sending, so a network failure drops them (no retry backlog). Without consent
   * (checked at send time, as it can be withdrawn at any moment) they are dropped unsent.
   */
  function flush(): Promise<void> {
    return serial(async () => {
      const counts = await deps.store.load();
      await deps.store.save({});
      if (!(await deps.canSend())) return;
      const payload = buildPayload(counts);
      if (payload.length === 0) return;
      try {
        await deps.fetch(FAILURES_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          cache: 'no-store',
        });
      } catch {
        // Dropped by design.
      }
    });
  }

  return { record, flush };
}

export type FailureTelemetry = ReturnType<typeof createFailureTelemetry>;

/** In-memory store, used when storage.session is unavailable. */
export function memoryStore(): CountStore {
  let counts: FailureCounts = {};
  return {
    load: async () => ({ ...counts }),
    save: async (next) => {
      counts = { ...next };
    },
  };
}
