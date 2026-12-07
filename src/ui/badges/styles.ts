/**
 * Tile badge CSS. Each badge has its own shadow root with a copy of this text in a <style>.
 * Browsers share the parsed stylesheet between shadow roots whose <style> text is identical,
 * so a page of badges costs one parse. Shape colours match the panel's (WCAG 3:1 for
 * graphics against the badge background in both schemes).
 *
 * The badge sits on product images, so it carries its own opaque background: the shape's
 * contrast never depends on the image. Its light-scheme border (#6e7781) is at least 3:1
 * against white and the retailers' light greys (down to #e5e5e5), so the badge's edge is
 * visible too. 24 × 24 CSS px including the border: the WCAG 2.2 minimum target size.
 *
 * The line's text size (#75) follows the user's browser font-size setting, as the panel's
 * does: em from a "medium" base on the host, not rem (which follows the retailer's <html>).
 * The badge itself is a fixed-size graphic.
 */
export const BADGE_CSS = `
:host { all: initial; font-size: medium; }
/* Corners: out of the tile's layout, pinned to the (positioned) box the host is in. */
:host([data-placement="top-right"]), :host([data-placement="bottom-right"]) {
  display: block; position: absolute; top: 0; right: 0; width: 0; height: 0; z-index: 2;
}
:host([data-placement="bottom-right"]) { top: auto; bottom: 0; }
/* Fallback when that box is not positioned: an in-flow, zero-height row (block/grid tiles). */
:host([data-placement="top-right"][data-flow]) {
  position: relative; width: auto; height: 0;
}
:host([data-placement="inline"]) {
  display: inline-block; position: relative; vertical-align: middle; margin: 0 4px;
}
.badge {
  --bg: #ffffff; --fg: #1f2328; --border: #6e7781; --focus: #0b57d0;
  --green: #1e7b34; --amber: #a35f00; --red: #b42318; --grey: #5f6b76; --missing: #4b535c;
  position: relative; display: inline-grid; place-items: center;
  box-sizing: border-box; width: 24px; height: 24px; border-radius: 999px;
  background: var(--bg); border: 1px solid var(--border);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
  cursor: default; outline: none;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
}
@media (prefers-color-scheme: dark) {
  .badge {
    --bg: #1c2128; --fg: #e6edf3; --border: #444c56; --focus: #8ab4f8;
    --green: #4cc46d; --amber: #f0a531; --red: #ff7b72; --grey: #9aa5b1; --missing: #b1bac4;
  }
}
:host([data-placement="top-right"]) .badge { position: absolute; top: 6px; right: 6px; }
:host([data-placement="bottom-right"]) .badge { position: absolute; bottom: 6px; right: 6px; }
.badge:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
.shape { display: block; }
.badge[data-state="green"] .shape { fill: var(--green); }
.badge[data-state="amber"] .shape { fill: var(--amber); }
.badge[data-state="red"] .shape { fill: var(--red); }
.badge[data-state="grey"] .shape { fill: var(--grey); }
.badge[data-state="missing"] .shape { fill: none; stroke: var(--missing); }
.tip {
  display: none; position: absolute; top: calc(100% + 4px); right: 0; z-index: 1;
  width: max-content; max-width: calc(220em / 12); padding: 4px 8px; border-radius: 4px;
  background: var(--fg); color: var(--bg);
  font-size: calc(12em / 16); line-height: 1.4; font-weight: 500; text-align: left; white-space: normal;
  pointer-events: none;
}
/*
 * With the Popover API the line is shown in the top layer (render.ts), so a tile or image
 * wrapper with overflow: hidden can't clip it. Placed in viewport coordinates by script.
 */
.tip[popover] { position: fixed; inset: auto; top: 0; left: 0; right: auto; margin: 0; border: 0; }
.tip[popover]:popover-open { display: block; }
/* Fallback without popover support: shown in place by CSS. */
:host([data-placement="inline"]) .tip:not([popover]) { right: auto; left: 0; }
:host([data-placement="bottom-right"]) .tip:not([popover]) { top: auto; bottom: calc(100% + 4px); }
.badge:hover .tip:not([popover]), .badge:focus .tip:not([popover]),
.badge.open .tip:not([popover]) { display: block; }
.badge.dismissed .tip:not([popover]) { display: none; }
/* Windows High Contrast and other forced-colour modes: keep the shapes visible. */
@media (forced-colors: active) {
  .badge { border-color: CanvasText; }
  .shape { fill: CanvasText; stroke: CanvasText; }
  .badge[data-state="missing"] .shape { fill: none; }
}
`;
