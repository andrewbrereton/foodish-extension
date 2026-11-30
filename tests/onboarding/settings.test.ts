import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  CONTRIBUTE_STORAGE_KEY,
  getContributeEnabled,
  setContributeEnabled,
} from '../../src/contribute/settings';

describe('contribution setting (storage.local)', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('defaults to on', async () => {
    expect(await getContributeEnabled()).toBe(true);
  });

  it('stores the choice under the namespaced key', async () => {
    const key = CONTRIBUTE_STORAGE_KEY.replace(/^local:/, '');
    expect(key).toBe('foodish:contribute:enabled');
    await setContributeEnabled(false);
    expect(await getContributeEnabled()).toBe(false);
    expect((await fakeBrowser.storage.local.get(key))[key]).toBe(false);
    await setContributeEnabled(true);
    expect(await getContributeEnabled()).toBe(true);
  });
});
