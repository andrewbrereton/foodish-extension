import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  createConsentCheck,
  getSendErrorCounts,
  SEND_ERROR_COUNTS_STORAGE_KEY,
  setSendErrorCounts,
  TELEMETRY_DATA_PERMISSION,
} from '../../src/telemetry/consent';

function check(opts: {
  browser: string;
  dataCollection?: string[] | 'missing' | 'throws';
  setting?: boolean | 'throws';
}) {
  return createConsentCheck({
    browser: opts.browser,
    getAllPermissions: async () => {
      if (opts.dataCollection === 'throws') throw new Error('no permissions API');
      if (opts.dataCollection === 'missing' || opts.dataCollection === undefined) {
        return {};
      }
      return { data_collection: opts.dataCollection };
    },
    getSetting: async () => {
      if (opts.setting === 'throws') throw new Error('storage unavailable');
      return opts.setting ?? true;
    },
  });
}

describe('canSendTelemetry on Firefox (data_collection permission)', () => {
  it('is true when technicalAndInteraction is granted', async () => {
    const can = check({ browser: 'firefox', dataCollection: [TELEMETRY_DATA_PERMISSION] });
    expect(await can()).toBe(true);
  });

  it('is false when it was declined', async () => {
    expect(await check({ browser: 'firefox', dataCollection: [] })()).toBe(false);
    expect(await check({ browser: 'firefox', dataCollection: ['websiteContent'] })()).toBe(false);
  });

  it('is false without built-in consent (no data_collection key) or on error', async () => {
    expect(await check({ browser: 'firefox', dataCollection: 'missing' })()).toBe(false);
    expect(await check({ browser: 'firefox', dataCollection: 'throws' })()).toBe(false);
  });

  it('ignores the Chrome setting', async () => {
    expect(await check({ browser: 'firefox', dataCollection: [], setting: true })()).toBe(false);
  });
});

describe('canSendTelemetry on Chrome (stored setting)', () => {
  it('follows the setting', async () => {
    expect(await check({ browser: 'chrome', setting: true })()).toBe(true);
    expect(await check({ browser: 'chrome', setting: false })()).toBe(false);
  });

  it('ignores Firefox permissions', async () => {
    const can = check({
      browser: 'chrome',
      dataCollection: [TELEMETRY_DATA_PERMISSION],
      setting: false,
    });
    expect(await can()).toBe(false);
  });

  it('is false if the setting cannot be read', async () => {
    expect(await check({ browser: 'chrome', setting: 'throws' })()).toBe(false);
  });
});

describe('send-error-counts setting (storage.local)', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('defaults to on', async () => {
    expect(await getSendErrorCounts()).toBe(true);
  });

  it('stores the choice under the namespaced key', async () => {
    const key = SEND_ERROR_COUNTS_STORAGE_KEY.replace(/^local:/, '');
    await setSendErrorCounts(false);
    expect(await getSendErrorCounts()).toBe(false);
    expect((await fakeBrowser.storage.local.get(key))[key]).toBe(false);
    await setSendErrorCounts(true);
    expect(await getSendErrorCounts()).toBe(true);
  });
});
