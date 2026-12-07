/**
 * Accessibility checks (issue #23); see docs/accessibility.md for what is checked by hand.
 *
 * axe-core runs on every Foodish surface in light and dark (emulated prefers-color-scheme) and
 * fails on serious or critical violations. The panel and badges live in open shadow roots,
 * which axe traverses; on retailer pages the scan is limited to Foodish's own hosts, since the
 * synthetic pages around them stand in for markup we don't own.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { expect, PAGES, PAGES_DIR, test } from './fixtures';
import { waitForSync } from './sync';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa', 'best-practice'];
const BLOCKING = new Set(['serious', 'critical']);
const SCHEMES = ['light', 'dark'] as const;

/**
 * Serve the Woolworths product page without its heading, so no panel anchor matches and the
 * panel shows as the floating tab. A page route takes precedence over the context's routes.
 */
async function serveWithoutAnchor(page: Page) {
  const html = readFileSync(path.join(PAGES_DIR, 'woolworths-product.html'), 'utf8');
  await page.route(PAGES.woolworthsProduct, (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: html.replace(/<h1>.*<\/h1>/, ''),
    }),
  );
}

/** Run axe and fail on serious or critical violations, listing each with its targets. */
async function audit(page: Page, include?: string) {
  let builder = new AxeBuilder({ page }).withTags(TAGS);
  if (include) builder = builder.include(include);
  const { violations, passes } = await builder.analyze();
  const blocking = violations
    .filter((v) => BLOCKING.has(v.impact ?? ''))
    .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' >> ')).join(', ')}`);
  expect(blocking).toEqual([]);
  // A guard against a scan that silently found nothing (e.g. a closed shadow root).
  expect(passes.length).toBeGreaterThan(0);
  return passes;
}

/** Elements in the shadow root of `host` that axe examined for colour contrast. */
function contrastChecked(passes: Awaited<ReturnType<typeof audit>>, host: string): number {
  const rule = passes.find((p) => p.id === 'color-contrast');
  return rule?.nodes.filter((n) => JSON.stringify(n.target).includes(host)).length ?? 0;
}

for (const scheme of SCHEMES) {
  test.describe(`${scheme} scheme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
    });

    test('product panel, expanded and with an additive card open (Coles, inline)', async ({
      page,
    }) => {
      await page.goto(PAGES.colesProduct);
      const panel = page.locator('foodish-panel section.panel');
      await expect(panel).toBeVisible();
      await expect(panel.locator('button.toggle')).toHaveAttribute('aria-expanded', 'true');
      const passes = await audit(page, 'foodish-panel');
      // axe reached inside the shadow root rather than stopping at the host.
      expect(contrastChecked(passes, 'foodish-panel')).toBeGreaterThan(5);

      await panel.locator('button.additive').first().click();
      await expect(panel.locator('.card')).toBeVisible();
      await audit(page, 'foodish-panel');
    });

    test('product panel, collapsed and expanded (Woolworths, floating)', async ({ page }) => {
      await serveWithoutAnchor(page);
      await page.goto(PAGES.woolworthsProduct);
      const panel = page.locator('foodish-panel section.panel.floating');
      await expect(panel).toBeVisible();
      await expect(panel.locator('button.toggle')).toHaveAttribute('aria-expanded', 'false');
      await audit(page, 'foodish-panel');
      await panel.locator('button.toggle').click();
      await expect(panel.locator('.body')).toBeVisible();
      await audit(page, 'foodish-panel');
    });

    test('list badges (Coles and Woolworths)', async ({
      page,
      context,
      serviceWorker,
      extensionId,
    }) => {
      await waitForSync(context, serviceWorker, extensionId);
      for (const url of [PAGES.colesList, PAGES.woolworthsList]) {
        await page.goto(url);
        await expect(page.locator('foodish-badge .badge[data-state="amber"]')).toHaveCount(1);
        await expect(page.locator('foodish-badge .badge[data-state="missing"]')).toHaveCount(1);
        await audit(page, 'foodish-badge');
        // With the line showing.
        await page.locator('foodish-badge .badge').first().focus();
        await expect(page.locator('foodish-badge .tip').first()).toBeVisible();
        await audit(page, 'foodish-badge');
      }
    });

    test('cart summary in the Coles trolley drawer, collapsed and expanded', async ({
      page,
      context,
      serviceWorker,
      extensionId,
    }) => {
      await waitForSync(context, serviceWorker, extensionId);
      await page.goto(PAGES.colesWithTrolley);
      await page.getByRole('button', { name: /View trolley/ }).click();
      const summary = page.locator('foodish-cart-summary section.cart');
      await expect(summary).toContainText('of this shop’s energy');
      const passes = await audit(page, 'foodish-cart-summary');
      expect(contrastChecked(passes, 'foodish-cart-summary')).toBeGreaterThan(2);
      await summary.getByRole('button', { name: 'Show details' }).click();
      await expect(summary.locator('.body')).toBeVisible();
      await audit(page, 'foodish-cart-summary');
    });

    test('cart summary in the Woolworths side cart, collapsed and expanded', async ({
      page,
      context,
      serviceWorker,
      extensionId,
    }) => {
      await waitForSync(context, serviceWorker, extensionId);
      await page.goto(PAGES.woolworthsWithCart);
      await page.getByRole('button', { name: 'View cart' }).click();
      const summary = page.locator('foodish-cart-summary section.cart');
      await expect(summary).toContainText('of this shop’s energy');
      const passes = await audit(page, 'foodish-cart-summary');
      expect(contrastChecked(passes, 'foodish-cart-summary')).toBeGreaterThan(2);
      await summary.getByRole('button', { name: 'Show details' }).click();
      await expect(summary.locator('.body')).toBeVisible();
      await audit(page, 'foodish-cart-summary');
    });

    test('popup, with search results showing', async ({ context, extensionId }) => {
      const page = await context.newPage();
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(`chrome-extension://${extensionId}/popup.html`);
      await expect(page.getByRole('button', { name: 'Sync now' })).toBeVisible();
      await audit(page);
      await page.getByLabel('Find an additive by number or name').fill('benzo');
      await expect(page.getByRole('list', { name: 'Matching additives' })).toBeVisible();
      await page.getByRole('button', { name: 'Reset contributor ID' }).click();
      await expect(page.getByRole('button', { name: 'Yes, reset it' })).toBeFocused();
      await audit(page);
    });

    test('onboarding', async ({ context, extensionId }) => {
      const page = await context.newPage();
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(`chrome-extension://${extensionId}/onboarding.html`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome to Foodish');
      await audit(page);
    });
  });
}

// ── Keyboard, semantics and layout checks axe can't make ─────────────────────

/** The element focused inside the panel's shadow root, described for assertions. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const host = document.activeElement;
    const el = host?.shadowRoot?.activeElement ?? host;
    if (!el || el === document.body) return 'body';
    const name = el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 40) ?? '';
    return `${el.localName}.${el.className} ${name}`.trim();
  });

test('panel keyboard flow: Tab order, Enter and Space, Esc, focus not trapped', async ({
  page,
}) => {
  await page.goto(PAGES.colesProduct);
  const panel = page.locator('foodish-panel section.panel');
  await expect(panel).toBeVisible();
  // Something focusable after the panel, to prove Tab leaves it.
  await page.evaluate(() => {
    const after = document.createElement('a');
    after.href = '#after';
    after.id = 'after';
    after.textContent = 'After the panel';
    document.body.append(after);
  });

  // Start just before the panel: the first Tab lands on the toggle.
  await page.locator('h1').evaluate((h) => {
    h.tabIndex = -1;
    h.focus();
  });
  await page.keyboard.press('Tab');
  await expect(panel.locator('button.toggle')).toBeFocused();

  // The toggle shows a focus indicator (3px outline from :focus-visible).
  const outline = await panel
    .locator('button.toggle')
    .evaluate((b) => getComputedStyle(b).outlineWidth);
  expect(outline).toBe('3px');

  // Then each additive, then on out of the panel: focus is never trapped.
  await page.keyboard.press('Tab');
  await expect(panel.locator('button.additive').first()).toBeFocused();
  await page.keyboard.press('Space');
  const card = panel.locator('.card');
  await expect(card).toBeVisible();
  // Focus moves to the card's heading; Tab continues through the card to its close button.
  await expect(card.locator('h4')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(card.getByRole('link')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(card.getByRole('button', { name: 'Close additive details' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await expect(panel.locator('button.additive').first()).toBeFocused();

  for (let i = 0; i < 20 && (await focused(page)) !== 'a. After the panel'; i++) {
    await page.keyboard.press('Tab');
  }
  expect(await focused(page)).toBe('a. After the panel');
  // And Shift+Tab goes back into the panel.
  await page.keyboard.press('Shift+Tab');
  expect(await focused(page)).not.toBe('a. After the panel');
  expect(await page.evaluate(() => document.activeElement?.localName)).toBe('foodish-panel');
});

test('panel semantics: a named region, an expandable toggle, and a status line', async ({
  page,
}) => {
  await page.goto(PAGES.colesProduct);
  const panel = page.locator('foodish-panel section.panel');
  await expect(panel).toBeVisible();
  await expect(page.getByRole('region', { name: 'Foodish' })).toBeVisible();
  const toggle = panel.getByRole('button', { name: /^Foodish/ });
  await expect(toggle).toHaveAttribute('aria-controls', 'foodish-panel-body');
  // The status line is a polite live region, so its result is announced when the panel loads.
  const status = panel.getByRole('status');
  await expect(status).toHaveCount(1);
  await expect(status).toHaveText(/NOVA|Processing level unknown/);
});

/** Width by which `el` overflows its own box (0 when it fits). */
const overflow = (el: Locator) => el.evaluate((e) => e.scrollWidth - e.clientWidth);

test('panel reflows at 320 CSS px (400% zoom) and at 200% zoom', async ({ page }) => {
  for (const viewport of [
    { width: 640, height: 360 },
    { width: 320, height: 256 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto(PAGES.colesProduct);
    const panel = page.locator('foodish-panel section.panel');
    await expect(panel).toBeVisible();
    expect(await overflow(panel)).toBeLessThanOrEqual(0);
    expect(await overflow(panel.locator('.toggle'))).toBeLessThanOrEqual(0);

    await page.goto(PAGES.woolworthsProduct);
    const floating = page.locator('foodish-panel section.panel');
    await floating.locator('button.toggle').click();
    const box = await floating.boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= viewport.width).toBe(true);
    await expect(floating.locator('button.toggle')).toBeInViewport();
  }
});

test('reduced motion turns off the chevron transition', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(PAGES.colesProduct);
  const chevron = page.locator('foodish-panel .chevron');
  await expect(chevron).toBeAttached();
  expect(await chevron.evaluate((c) => getComputedStyle(c).transitionDuration)).toBe('0s');
});

test('badges are at least 24 by 24 CSS px and have a solid backing', async ({
  page,
  context,
  serviceWorker,
  extensionId,
}) => {
  await waitForSync(context, serviceWorker, extensionId);
  for (const url of [PAGES.colesList, PAGES.woolworthsList]) {
    await page.goto(url);
    const badges = page.locator('foodish-badge .badge');
    await expect(badges).toHaveCount(2);
    for (const badge of await badges.all()) {
      const box = await badge.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(24);
      expect(box?.height).toBeGreaterThanOrEqual(24);
      const bg = await badge.evaluate((b) => getComputedStyle(b).backgroundColor);
      expect(bg).toMatch(/^rgb\(/); // opaque: rgb(), not rgba() or transparent
    }
  }
});

// ── Badges and the product link: no nested interactive content ──────────────

/**
 * Serve a list page whose image wrapper (the bundled badge anchor) sits inside the product
 * link, as when a site wraps the whole tile in its link: the badge lands inside the link.
 */
async function serveLinkedTiles(page: Page, url: string) {
  const file = url === PAGES.colesList ? 'coles-list.html' : 'woolworths-list.html';
  const original = readFileSync(path.join(PAGES_DIR, file), 'utf8');
  let html = original;
  if (url === PAGES.colesList) {
    html = html.replace(
      /<div class="(coles-targeting-ProductTileImageWrapper)" style="([^"]*)"><a class="product__link product__image" href="([^"]*)">Pack shot<\/a><\/div>/g,
      '<a class="product__link product__image" href="$3"><div class="$1" style="$2">Pack shot</div></a>',
    );
  } else {
    html = html.replace(
      'tile.append(link);\n    return tile;',
      "var wrap = document.createElement('a'); wrap.href = link.href; wrap.textContent = 'Pack shot'; wrap.prepend(image); tile.prepend(wrap); tile.append(link);\n    return tile;",
    );
  }
  expect(html).not.toBe(original);
  await page.route(url, (route) =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }),
  );
}

/** Focusable elements inside a link or button, looking through open shadow roots. */
const nestedFocusables = (page: Page) =>
  page.evaluate(() => {
    const found: string[] = [];
    const walk = (root: ParentNode, inControl: boolean) => {
      for (const el of root.querySelectorAll('*')) {
        const control = el.closest('a[href], button') !== null || inControl;
        const focusable =
          (el as HTMLElement).tabIndex >= 0 &&
          (el.hasAttribute('tabindex') || el.matches('a[href], button, input, select, textarea'));
        if (control && focusable && el.closest('a[href], button') !== el) {
          found.push(`${el.localName}.${el.className}`);
        }
        if (el.shadowRoot) walk(el.shadowRoot, control);
      }
    };
    walk(document, false);
    return found;
  });

/** axe's nested-interactive rule over the tiles (links included), not just the badge hosts. */
async function auditNested(page: Page) {
  const { violations, passes } = await new AxeBuilder({ page })
    .withRules(['nested-interactive'])
    .analyze();
  expect(violations.map((v) => v.nodes.map((n) => n.target.join(' >> ')))).toEqual([]);
  return passes;
}

test('badges add no focusable control inside a product link (bundled anchors)', async ({
  page,
  context,
  serviceWorker,
  extensionId,
}) => {
  await waitForSync(context, serviceWorker, extensionId);
  for (const url of [PAGES.colesList, PAGES.woolworthsList]) {
    await page.goto(url);
    await expect(page.locator('foodish-badge .badge')).toHaveCount(2);
    await auditNested(page);
    expect(await nestedFocusables(page)).toEqual([]);
    // The badge is its own control beside the link, reachable by keyboard.
    for (const host of await page.locator('foodish-badge').all()) {
      expect(await host.evaluate((h) => h.closest('a, button'))).toBeNull();
    }
    await expect(page.locator('[aria-describedby^="foodish-badge-desc-"]')).toHaveCount(0);
  }
});

test('a badge inside a product link describes the link and is not focusable', async ({
  page,
  context,
  serviceWorker,
  extensionId,
}) => {
  await waitForSync(context, serviceWorker, extensionId);
  for (const url of [PAGES.colesList, PAGES.woolworthsList]) {
    await serveLinkedTiles(page, url);
    await page.goto(url);
    const badges = page.locator('foodish-badge .badge');
    await expect(badges).toHaveCount(2);
    for (const host of await page.locator('foodish-badge').all()) {
      expect(await host.evaluate((h) => h.parentElement?.closest('a') !== null)).toBe(true);
    }
    await auditNested(page);
    expect(await nestedFocusables(page)).toEqual([]);
    await audit(page, 'foodish-badge');

    // The link keeps its own name and carries the badge's words as its description.
    const link = page.getByRole('link', { name: 'Pack shot' }).first();
    await expect(link).toHaveAccessibleName('Pack shot');
    await expect(link).toHaveAccessibleDescription(/^Foodish, (amber|not rated): /);

    // Keyboard: focus goes to the link (never to the badge), and shows the line; Esc hides it.
    await link.focus();
    await expect(page.locator('foodish-badge .tip').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('foodish-badge .tip').first()).toBeHidden();
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.localName)).not.toBe('foodish-badge');
    await page.unroute(url);
  }
});

/** Computed font size, in px, of the first match inside the panel. */
const fontPx = (el: Locator) => el.evaluate((e) => Number.parseFloat(getComputedStyle(e).fontSize));

test('panel text follows the browser font size, not the retailer root font size (#75)', async ({
  page,
}) => {
  // A retailer that shrinks rem (html { font-size: 62.5% }) does not shrink the panel.
  await page.route(PAGES.colesProduct, async (route) => {
    const html = readFileSync(path.join(PAGES_DIR, 'coles-product.html'), 'utf8');
    await route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: html.replace('<head>', '<head><style>html { font-size: 62.5%; }</style>'),
    });
  });
  await page.goto(PAGES.colesProduct);
  const panel = page.locator('foodish-panel section.panel');
  await expect(panel).toBeVisible();
  expect(await fontPx(panel)).toBeCloseTo(14, 1);
  expect(await fontPx(panel.locator('.footer'))).toBeCloseTo(12, 1);
});

test.describe('at 200% browser font size (32px default)', () => {
  test.use({ defaultFontSize: 32 });

  test('panel text doubles, still passes axe, and reflows', async ({ page }) => {
    await page.goto(PAGES.colesProduct);
    const panel = page.locator('foodish-panel section.panel');
    await expect(panel).toBeVisible();
    expect(await fontPx(panel)).toBeCloseTo(28, 1);
    expect(await fontPx(panel.locator('.footer'))).toBeCloseTo(24, 1);
    await audit(page, 'foodish-panel');
    expect(await overflow(panel)).toBeLessThanOrEqual(0);
  });

  test('badge line and cart summary text double too, and still pass axe', async ({
    page,
    context,
    serviceWorker,
    extensionId,
  }) => {
    await waitForSync(context, serviceWorker, extensionId);
    await page.goto(PAGES.colesList);
    await page.locator('foodish-badge .badge').first().focus();
    const tip = page.locator('foodish-badge .tip').first();
    await expect(tip).toBeVisible();
    expect(await fontPx(tip)).toBeCloseTo(24, 1);
    await audit(page, 'foodish-badge');

    await page.goto(PAGES.colesWithTrolley);
    await page.getByRole('button', { name: /View trolley/ }).click();
    const summary = page.locator('foodish-cart-summary section.cart');
    await expect(summary).toContainText('of this shop’s energy');
    expect(await fontPx(summary)).toBeCloseTo(26, 1);
    await audit(page, 'foodish-cart-summary');
  });
});
