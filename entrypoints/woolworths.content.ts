import { startPageWatcher } from '@/src/extract/content';
import { createProductPanel } from '@/src/ui/panel';

export default defineContentScript({
  matches: ['https://*.woolworths.com.au/*'],
  runAt: 'document_idle',
  main(ctx) {
    // Marker for the end-to-end tests (tests/e2e): the content script injected and ran.
    document.documentElement.dataset.foodish = 'ready';
    const panel = createProductPanel(ctx, 'woolworths');
    ctx.onInvalidated(startPageWatcher('woolworths', (snapshot) => void panel.update(snapshot)));
    ctx.onInvalidated(() => panel.dispose());
  },
});
