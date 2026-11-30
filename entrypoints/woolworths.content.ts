import { startPageWatcher } from '@/src/extract/content';

export default defineContentScript({
  matches: ['https://*.woolworths.com.au/*'],
  runAt: 'document_idle',
  main(ctx) {
    ctx.onInvalidated(startPageWatcher('woolworths'));
  },
});
