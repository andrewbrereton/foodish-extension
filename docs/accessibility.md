# Accessibility

Foodish aims for WCAG 2.2 AA on everything it draws: the product panel, the list-page tile badges, the cart summary, the toolbar popup and the onboarding screen. This page records what is checked, how, and what is known not to be covered yet. It was first written for issue #23 (December 2026); the cart summary was added with #21.

## Automated checks (CI)

`tests/e2e/a11y.spec.ts` runs [axe-core](https://github.com/dequelabs/axe-core) through `@axe-core/playwright` in the `e2e` CI job (`pnpm e2e`). The job fails on any violation of **serious** or **critical** impact. Minor and moderate findings are not gated, but are visible in the report.

- **Rules:** the WCAG 2.0, 2.1 and 2.2 A and AA tags, plus axe's best-practice rules. This includes `color-contrast` and `target-size`.
- **Schemes:** every scan runs twice, with `prefers-color-scheme` emulated as light and as dark.
- **Surfaces and states:**
  - the product panel inline on the synthetic Coles page, expanded, then with an additive card open;
  - the product panel as the floating tab (no anchor matched) on the synthetic Woolworths page, collapsed, then expanded;
  - tile badges on the synthetic Coles and Woolworths list pages, at rest and with the hover/focus line showing;
  - the cart summary docked in the synthetic Coles trolley drawer and in the synthetic Woolworths side cart, each with details collapsed, then expanded;
  - the popup, at rest, then with additive search results and the "Reset contributor ID" confirmation showing;
  - the onboarding page.
- **Shadow DOM:** the panel and each badge render in an **open** shadow root (WXT's `createShadowRootUi` default for the panel; `attachShadow({ mode: 'open' })` for badges). axe traverses open shadow roots, so no component has to be tested in isolation. The panel test asserts that axe checked colour contrast on elements inside the panel's shadow root, so a change to a closed root (which axe can't enter) fails the test instead of passing an empty scan. On retailer pages the scan is limited to Foodish's own hosts (`foodish-panel`, `foodish-badge`, `foodish-cart-summary`), because the synthetic page around them stands in for markup Foodish doesn't own.

The same spec also checks, without axe:

- **Keyboard flow on the panel:** Tab from the content before the panel reaches the toggle, then each additive; Space opens the additive card and moves focus to its heading; Tab continues to the card's link and Close button; Esc closes the card and returns focus to the additive; Tab carries on out of the panel to the page, and Shift+Tab comes back (focus is never trapped). The toggle has a visible 3 px focus outline.
- **Semantics:** the panel is a region named "Foodish", the toggle controls the panel body, and there is exactly one status live region.
- **Font size:** the badge line and the cart summary text double at a 32px default and pass axe. The panel's text doubles at a 32px browser default font size (200%), passes axe and does not overflow; a retailer `html { font-size: 62.5% }` does not shrink it.
- **Reflow:** at 640 × 360 (1280 × 720 at 200% zoom) and 320 × 256 (400% zoom) the inline panel has no horizontal overflow, and the floating panel stays inside the viewport with its toggle visible.
- **Reduced motion:** with `prefers-reduced-motion: reduce` the chevron has no transition.
- **Badge size and backing:** each badge is at least 24 × 24 CSS px and has an opaque background.
- **No nested interactive content (#75):** on both list pages, axe's `nested-interactive` rule runs over the whole tiles (links included), and a check through the open shadow roots finds no focusable element inside a link or button. With the bundled anchors the badge sits beside the product link, as its own focusable control. A second test serves tiles whose image wrapper is inside the product link (as when a site wraps the whole tile in its link): the badge is then not focusable and hidden from the accessibility tree, the link keeps its own name and gets the badge's words as its accessible description (`aria-describedby`), and focusing the link shows the badge's line (Esc hides it).

Unit tests (`tests/ui/panel.test.tsx`) cover the live-region announcement and its wording, native buttons and links only, collapse and expand, the floating tab starting collapsed, card focus and Esc, and that `src/ui` never sets HTML from strings.

## Manual checks

Done by reading the code and running the extension in Chromium against the synthetic pages, December 2026.

| Area | What was checked | Result |
| --- | --- | --- |
| Keyboard | Tab order through panel, badges, popup and onboarding; Enter and Space on every control; Esc closes the additive card and the badge line (WCAG 1.4.13); focus visible on every control; no focus traps. | Native `<button>`, `<a>`, `<input>` and `<select>` only, so Enter and Space work everywhere. Every surface has a 3 px `:focus-visible` outline in a colour that meets 3:1 in both schemes. |
| Screen-reader semantics | Roles and names of the panel region, toggle (`aria-expanded`, `aria-controls`), additive buttons (`aria-expanded`), the card (`aria-labelledby`), the nutrition table (column and row headers), badges (`role="img"` with a full accessible name), popup and onboarding form controls (labels, `aria-describedby` hints, `role="status"` and `role="alert"` messages). | **Fixed:** the panel had no live region, so its result was not announced when it appeared (including after SPA navigation). It now has a visually hidden polite `role="status"` line, filled one frame after mount so screen readers announce it, e.g. "Foodish: Ultra-processed (NOVA 4). No flagged additives. Unconfirmed." It adds counts of additives not yet assessed and of watch-list matches. |
| Colour never the only cue | Panel colour chip, tile badges, additive and UPF highlights, watch-list alerts, regulatory badges. | The chip has a shape and a text label. Badges have a distinct shape per state (circle, triangle, diamond, filled square, hollow ring) and an accessible name and hover/focus line in words. Additives and UPF markers carry visible text tags ("INS", "UPF"); alerts carry a "!" or "?" mark and text; regulatory badges have a symbol and text. |
| Contrast (AA) | Text 4.5:1 and graphics 3:1, both schemes, in the panel, badges, popup and onboarding. For badges, also against white and the retailers' light greys (checked down to `#e5e5e5`). | Badge shapes sit on the badge's own opaque background (5.0:1 or more in light, 6.4:1 or more in dark), so they never depend on the product image behind them. **Fixed:** the light badge border was `#c9ced4` (1.3–1.6:1 against white and light greys), so the badge's edge was hard to see on a white pack shot. It is now `#6e7781`: 4.6:1 on white, 3.6:1 on `#e5e5e5`. The dark badge's background is 12.8:1 or more against those page colours. |
| Reduced motion | Panel and badges. | The only animation is the panel's chevron rotation, which is off under `prefers-reduced-motion: reduce`. Badges and the badge line don't animate. |
| Text resize and zoom | Browser zoom to 200% and 400% (via viewport size), and the browser's default font-size setting. | Content reflows without horizontal scrolling at 200% and 400% zoom. See the limitation on font-size settings below. |
| Target size (WCAG 2.5.8) | Every control at least 24 × 24 CSS px, or within an exception. | **Fixed:** badges were 22 × 22 (border included). They are now 24 × 24. The panel toggle and Close button, and popup and onboarding buttons, are larger. Additive buttons are inline in the ingredient sentence (the inline exception). Popup and onboarding checkboxes are drawn smaller (about 15 and 20 px) but each has a clickable label beside it and no other target within 24 px (the spacing exception). |
| Forced colours | Windows High Contrast and other forced-colour modes. | **Added:** the chip and badge shapes now use `CanvasText` in forced-colour mode, so they stay visible instead of keeping colours the user's theme overrides. Hollow shapes stay hollow. |

## Known limitations

- **No screen-reader run yet.** Issue #23 asks for testing with VoiceOver and NVDA. The semantics above were checked by reading the accessibility tree in Chromium and with axe, not with a real screen reader. A pass with VoiceOver (macOS, in Chrome and Firefox) and NVDA (Windows, in Firefox and Chrome) is still to do before release.
- **Firefox is not tested automatically.** The e2e suite runs Chromium only. The markup and CSS are the same in the Firefox build.
- **Live retailer pages are not scanned in CI.** The synthetic pages reproduce the tile and anchor structure, not the retailers' full styles. If a live tile puts the badge inside the product link, the badge describes the link instead of being focusable (see above); how VoiceOver and NVDA announce that description is part of the screen-reader run still to do.
- **Font-size settings.** The text sizes of the panel, the badge line and the cart summary are in `em` from a `font-size: medium` base on each shadow host, so they follow the browser's default font-size setting and ignore the retailer's `<html>` font size (`rem` would follow the page, which a site can set to anything). E2e tests check them at a 32px default (200%) with axe. The badge itself stays a fixed 24 × 24 px graphic, and spacing stays in px. Browser zoom (Ctrl/Cmd +) scales everything and is covered above; the browser's default font-size setting changes the popup and onboarding pages only where they use `rem` for spacing, not their base text size.
- **Minor and moderate axe findings don't fail CI.** Only serious and critical do.
- **Cart summary:** only axe (Coles and Woolworths) and the keyboard check in `tests/e2e/smoke.spec.ts` (details open with Enter, `aria-expanded`) cover it; the manual checks above predate it.
