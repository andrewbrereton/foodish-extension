import { canSendTelemetry } from './consent';
import {
  type CountStore,
  createFailureTelemetry,
  type FailureCounts,
  memoryStore,
} from './failures';
import { REPORT_FAILURE_MESSAGE } from './report';

export const FLUSH_ALARM = 'foodish/failure-flush';
const FLUSH_PERIOD_MINUTES = 60;
const STORAGE_KEY = 'telemetry.failureCounts';

/**
 * Placeholder until extract rules are loaded at runtime (#7); then pass the active rules
 * version instead.
 */
const RULES_VERSION_UNKNOWN = 'unknown';

/** storage.session survives service-worker restarts within a browser session. */
function sessionStore(): CountStore {
  const session = browser.storage?.session;
  if (!session) return memoryStore();
  return {
    async load() {
      const got = await session.get(STORAGE_KEY);
      const counts = got[STORAGE_KEY];
      return counts && typeof counts === 'object' ? { ...(counts as FailureCounts) } : {};
    },
    async save(counts) {
      await session.set({ [STORAGE_KEY]: counts });
    },
  };
}

/** Background: count failure reports from our content scripts and flush them hourly. */
export function setupFailureTelemetry(options?: {
  getRulesVersion?: () => string | Promise<string>;
}) {
  const telemetry = createFailureTelemetry({
    store: sessionStore(),
    extVersion: browser.runtime.getManifest().version,
    getRulesVersion: options?.getRulesVersion ?? (() => RULES_VERSION_UNKNOWN),
    fetch: (input, init) => fetch(input, init),
    canSend: canSendTelemetry,
  });

  browser.runtime.onMessage.addListener((message: unknown, sender) => {
    if (sender.id !== browser.runtime.id) return;
    if (
      !message ||
      typeof message !== 'object' ||
      (message as { type?: unknown }).type !== REPORT_FAILURE_MESSAGE
    ) {
      return;
    }
    const { retailer, pageType, field } = message as Record<string, unknown>;
    void telemetry.record({ retailer, pageType, field });
  });

  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === FLUSH_ALARM) void telemetry.flush();
  });

  // Create the alarm only if it doesn't exist: re-creating it on every service-worker
  // start would reset the timer and could stop it from ever firing.
  void browser.alarms.get(FLUSH_ALARM).then((existing) => {
    if (!existing) {
      browser.alarms.create(FLUSH_ALARM, {
        delayInMinutes: FLUSH_PERIOD_MINUTES,
        periodInMinutes: FLUSH_PERIOD_MINUTES,
      });
    }
  });

  return telemetry;
}
