import { startPageWatcher } from '@/src/extract/content';
import { createListBadges } from '@/src/ui/badges';
import { createCartSummary } from '@/src/ui/cart';
import { createProductPanel } from '@/src/ui/panel';

export default defineContentScript({
  matches: ['https://*.coles.com.au/*'],
  runAt: 'document_idle',
  main(ctx) {
    // Marker for the end-to-end tests (tests/e2e): the content script injected and ran.
    document.documentElement.dataset.foodish = 'ready';
    const panel = createProductPanel(ctx, 'coles');
    const badges = createListBadges('coles');
    const cart = createCartSummary('coles');
    ctx.onInvalidated(
      startPageWatcher('coles', (snapshot) => {
        void panel.update(snapshot);
        badges.update(snapshot);
        cart.update(snapshot);
      }),
    );
    ctx.onInvalidated(() => {
      panel.dispose();
      badges.dispose();
      cart.dispose();
    });
  },
});
