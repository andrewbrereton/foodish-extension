/** Background: open the onboarding and consent screen when Foodish is first installed (#19). */

/** Path of the onboarding page in the built extension. */
export const ONBOARDING_PATH = '/onboarding.html';

/**
 * Open the onboarding page on a fresh install only: not on update, browser update or a shared
 * module update. Register at the top level of the background so the event isn't missed.
 */
export function setupOnboarding() {
  browser.runtime.onInstalled.addListener(({ reason }) => {
    if (reason !== 'install') return;
    void browser.tabs.create({ url: browser.runtime.getURL(ONBOARDING_PATH) });
  });
}
