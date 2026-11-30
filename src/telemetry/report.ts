import type { FailureEvent } from './failures';

/** runtime message type for a failure report from a content script. */
export const REPORT_FAILURE_MESSAGE = 'foodish/report-failure';

export interface ReportFailureMessage extends FailureEvent {
  type: typeof REPORT_FAILURE_MESSAGE;
}

/**
 * Content scripts: report that extracting `field` failed on a recognised page. Sends only
 * the retailer, page type and field to the background, which counts and batches them.
 * Never throws.
 */
export async function reportFailure(event: FailureEvent): Promise<void> {
  const message: ReportFailureMessage = {
    type: REPORT_FAILURE_MESSAGE,
    retailer: event.retailer,
    pageType: event.pageType,
    field: event.field,
  };
  try {
    await browser.runtime.sendMessage(message);
  } catch {
    // The background may be restarting; one lost count doesn't matter.
  }
}
