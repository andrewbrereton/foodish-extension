import { startPageWatcher } from '@/src/extract/content';
import { createListBadges } from '@/src/ui/badges';
import { createCartSummary } from '@/src/ui/cart';
import { createProductPanel } from '@/src/ui/panel';

export default defineContentScript({
  matches: ['https://*.woolworths.com.au/*'],
  runAt: 'document_idle',
  main(ctx) {
    // Marker for the end-to-end tests (tests/e2e): the content script injected and ran.
    document.documentElement.dataset.foodish = 'ready';
    const panel = createProductPanel(ctx, 'woolworths');
    const badges = createListBadges('woolworths');
    // The cart is a side drawer on any page (/shop/cart redirects to /): see docs/retailer-data.md.
    const cart = createCartSummary('woolworths');
    ctx.onInvalidated(
      startPageWatcher('woolworths', (snapshot) => {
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
