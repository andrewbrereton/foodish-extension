import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { ONBOARDING_PATH, setupOnboarding } from '../../src/onboarding/background';

describe('setupOnboarding', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  async function trigger(reason: Browser.runtime.InstalledDetails['reason']) {
    const create = vi.spyOn(fakeBrowser.tabs, 'create');
    setupOnboarding();
    await fakeBrowser.runtime.onInstalled.trigger({ reason } as Browser.runtime.InstalledDetails);
    return create;
  }

  it('opens the onboarding page on install', async () => {
    const create = await trigger('install');
    expect(create).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledWith({ url: fakeBrowser.runtime.getURL(ONBOARDING_PATH) });
  });

  it.each(['update', 'chrome_update', 'shared_module_update'] as const)(
    'does nothing on %s',
    async (reason) => {
      const create = await trigger(reason);
      expect(create).not.toHaveBeenCalled();
    },
  );
});
