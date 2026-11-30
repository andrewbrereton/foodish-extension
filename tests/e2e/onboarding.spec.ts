/** The install-time onboarding and consent screen (issue #19). */
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';

declare const chrome: typeof browser;

/** The onboarding tab, which the background opens on install, possibly before we look. */
async function onboardingTab(context: BrowserContext, extensionId: string): Promise<Page> {
  const url = `chrome-extension://${extensionId}/onboarding.html`;
  const existing = context.pages().find((p) => p.url() === url);
  if (existing) return existing;
  return context.waitForEvent('page', { predicate: (p) => p.url() === url, timeout: 10_000 });
}

test('the onboarding page opens on install, with both choices pre-ticked', async ({
  context,
  extensionId,
}) => {
  const page = await onboardingTab(context, extensionId);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome to Foodish');
  const contribute = page.getByLabel(
    'Share new or changed product data to help keep Foodish accurate',
  );
  const errorCounts = page.getByLabel('Send anonymous error counts');
  await expect(contribute).toBeChecked();
  await expect(errorCounts).toBeChecked();

  // Unticking saves straight away.
  await contribute.uncheck();
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const got = await chrome.storage.local.get('foodish:contribute:enabled');
        return got['foodish:contribute:enabled'];
      }),
    )
    .toBe(false);

  // Done closes the tab.
  const closed = page.waitForEvent('close');
  await page.getByRole('button', { name: 'Done' }).click();
  await closed;
});
