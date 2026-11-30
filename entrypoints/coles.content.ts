import { startPageWatcher } from '@/src/extract/content';
import { createProductPanel } from '@/src/ui/panel';

export default defineContentScript({
  matches: ['*://*.coles.com.au/*'],
  runAt: 'document_idle',
  main(ctx) {
    const panel = createProductPanel(ctx, 'coles');
    ctx.onInvalidated(startPageWatcher('coles', (snapshot) => void panel.update(snapshot)));
    ctx.onInvalidated(() => panel.dispose());
  },
});
