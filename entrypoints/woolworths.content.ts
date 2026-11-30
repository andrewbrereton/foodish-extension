import { retailerFromHost } from '@/src/retailer';

export default defineContentScript({
  matches: ['*://*.woolworths.com.au/*'],
  runAt: 'document_idle',
  main() {
    console.info('[foodish] content script loaded', {
      retailer: retailerFromHost(location.hostname),
      path: location.pathname,
    });
  },
});
