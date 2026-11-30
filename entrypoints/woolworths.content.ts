import { startPageWatcher } from '@/src/extract/content';
import { createProductPanel } from '@/src/ui/panel';

export default defineContentScript({
  matches: ['*://*.woolworths.com.au/*'],
  runAt: 'document_idle',
  main(ctx) {
    const panel = createProductPanel(ctx, 'woolworths');
    ctx.onInvalidated(startPageWatcher('woolworths', (snapshot) => void panel.update(snapshot)));
    ctx.onInvalidated(() => panel.dispose());
  },
});
