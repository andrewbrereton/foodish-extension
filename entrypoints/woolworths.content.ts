import { startPageWatcher } from '@/src/extract/content';

export default defineContentScript({
  matches: ['https://*.woolworths.com.au/*'],
  runAt: 'document_idle',
  main(ctx) {
    // Marker for the end-to-end tests (tests/e2e): the content script injected and ran.
    document.documentElement.dataset.foodish = 'ready';
    ctx.onInvalidated(startPageWatcher('woolworths'));
  },
});
