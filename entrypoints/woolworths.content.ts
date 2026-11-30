import { retailerFromHost } from '@/src/retailer';

export default defineContentScript({
  matches: ['*://*.woolworths.com.au/*'],
  runAt: 'document_idle',
  main() {
    // Marker for the end-to-end tests (tests/e2e): the content script injected and ran.
    document.documentElement.dataset.foodish = 'ready';
    console.info('[foodish] content script loaded', {
      retailer: retailerFromHost(location.hostname),
      path: location.pathname,
    });
  },
});
