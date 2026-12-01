/**
 * Panel CSS. Self-contained: it lives in the shadow root, so retailer styles can't reach it
 * and it can't reach the page. System fonts only. Text colours meet WCAG AA (4.5:1) on their
 * backgrounds in both schemes; shapes and borders meet 3:1.
 *
 * Font sizes (#75) scale with the user's browser font-size setting. The base is set on the
 * shadow host as "medium" (the browser's default size, 16px unless the user changes it), and
 * every size below is in em from there, written as calc(<px at the default>em / <parent px>)
 * so the intended size stays readable. Not rem: rem follows the retailer's <html> font-size,
 * which the page controls.
 */
export const PANEL_CSS = `
:host { all: initial; font-size: medium; }
.panel {
  --bg: #ffffff;
  --fg: #1f2328;
  --muted: #4b535c;
  --border: #c9ced4;
  --focus: #0b57d0;
  --link: #0b57d0;
  --additive-bg: #eef1fb;
  --additive-line: #3f51b5;
  --upf-bg: #fff1d6;
  --upf-fg: #6b3d00;
  --alert-bg: #fde8e8;
  --alert-fg: #7f1d1d;
  --green-bg: #e3f4e8; --green-fg: #14532d; --green-shape: #1e7b34;
  --amber-bg: #fff4d6; --amber-fg: #6b3d00; --amber-shape: #a35f00;
  --red-bg: #fde8e8;   --red-fg: #7f1d1d;   --red-shape: #b42318;
  --grey-bg: #eceff1;  --grey-fg: #37414b;  --grey-shape: #5f6b76;

  box-sizing: border-box;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: calc(14em / 16);
  line-height: 1.45;
  color: var(--fg);
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  margin: 12px 0;
  max-width: 640px;
  text-align: left;
}
@media (prefers-color-scheme: dark) {
  .panel {
    --bg: #1c2128;
    --fg: #e6edf3;
    --muted: #b1bac4;
    --border: #444c56;
    --focus: #8ab4f8;
    --link: #8ab4f8;
    --additive-bg: #262c4a;
    --additive-line: #9fa8da;
    --upf-bg: #3d2c0b;
    --upf-fg: #ffd58a;
    --alert-bg: #4a1d1d;
    --alert-fg: #ffd2d2;
    --green-bg: #12301c; --green-fg: #b6f0c6; --green-shape: #4cc46d;
    --amber-bg: #3d2c0b; --amber-fg: #ffd58a; --amber-shape: #f0a531;
    --red-bg: #4a1d1d;   --red-fg: #ffd2d2;   --red-shape: #ff7b72;
    --grey-bg: #2d333b;  --grey-fg: #d1d7de;  --grey-shape: #9aa5b1;
  }
}
.panel *, .panel *::before, .panel *::after { box-sizing: inherit; }
.panel.floating {
  position: fixed;
  top: 20vh;
  right: 0;
  z-index: 2147483000;
  margin: 0;
  width: 360px;
  max-width: calc(100vw - 16px);
  max-height: 70vh;
  overflow: auto;
  border-right: none;
  border-radius: 8px 0 0 8px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
}
.panel.floating:not(.open) { width: 220px; }
h2, h3, h4, p, ul, table { margin: 0; padding: 0; font: inherit; }
h3 { font-weight: 600; margin: 12px 0 4px; font-size: 1em; }
h4 { font-weight: 600; font-size: calc(15em / 14); margin-bottom: 4px; }
ul { list-style: none; }
button { font: inherit; color: inherit; cursor: pointer; }
a { color: var(--link); }
:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
.sr-only {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;
}

.toggle {
  display: flex; align-items: center; gap: 12px; width: 100%;
  background: transparent; border: none; border-radius: 8px;
  padding: 10px 12px; text-align: left;
}
.brand { font-weight: 700; flex: none; }
.summary { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; flex: 1; }
.nova { font-weight: 600; }
.status, .unassessed { color: var(--muted); font-size: calc(13em / 14); }
.chevron {
  flex: none; width: 8px; height: 8px;
  border-right: 2px solid currentColor; border-bottom: 2px solid currentColor;
  transform: rotate(45deg); transition: transform 150ms ease;
}
.open .chevron { transform: rotate(-135deg); }

.chip {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 1px 8px; border-radius: 999px; font-size: calc(13em / 14); font-weight: 600;
  border: 1px solid currentColor;
}
.shape { flex: none; }
.chip-green { background: var(--green-bg); color: var(--green-fg); }
.chip-green .shape { fill: var(--green-shape); stroke: var(--green-shape); }
.chip-amber { background: var(--amber-bg); color: var(--amber-fg); }
.chip-amber .shape { fill: var(--amber-shape); stroke: var(--amber-shape); }
.chip-red { background: var(--red-bg); color: var(--red-fg); }
.chip-red .shape { fill: var(--red-shape); stroke: var(--red-shape); }
.chip-grey { background: var(--grey-bg); color: var(--grey-fg); }
.chip-grey .shape { stroke: var(--grey-shape); }

.body { padding: 0 12px 12px; border-top: 1px solid var(--border); }
.body[hidden] { display: none; }

.alerts { margin-top: 10px; display: grid; gap: 6px; }
.alert {
  display: flex; gap: 8px; align-items: baseline;
  background: var(--alert-bg); color: var(--alert-fg);
  border-left: 4px solid currentColor; padding: 6px 8px; border-radius: 4px; font-weight: 600;
}
.alert-mark {
  flex: none; display: inline-grid; place-items: center; width: calc(18em / 12); height: calc(18em / 12);
  border: 2px solid currentColor; border-radius: 3px; font-size: calc(12em / 14); line-height: 1;
}

.ingredients { line-height: 1.9; }
.ingredients.raw { color: var(--muted); }
.unknown { color: var(--muted); font-style: italic; }
.additive {
  display: inline; padding: 0 2px; margin: 0;
  background: var(--additive-bg); border: none; border-bottom: 2px dashed var(--additive-line);
  border-radius: 2px; text-align: inherit;
}
.additive[aria-expanded="true"] { border-bottom-style: solid; }
mark.upf, .additive.upf { background: var(--upf-bg); color: var(--upf-fg); padding: 0 2px; }
.tag {
  display: inline-block; margin-left: 3px; padding: 0 4px; border-radius: 3px;
  font-size: calc(11em / 14); font-weight: 700; line-height: 1.5; vertical-align: 1px;
  border: 1px solid currentColor;
}
.tag-additive { color: var(--additive-line); }
.tag-upf { color: var(--upf-fg); }
.tag-unassessed { color: var(--muted); font-weight: 400; border-style: dashed; }
.legend { margin-top: 4px; font-size: calc(12em / 14); color: var(--muted); }
.legend .tag { font-size: calc(11em / 12); /* in the 12px legend */ }

.card {
  margin-top: 8px; padding: 10px 12px; border: 1px solid var(--border);
  border-left: 4px solid var(--additive-line); border-radius: 6px;
}
.card p { margin: 4px 0; }
.card .sources { font-size: calc(12em / 14); color: var(--muted); }
.card .ins { color: var(--muted); font-weight: 400; font-size: calc(13em / 15); /* in the 15px h4 */ }
.label { font-weight: 600; }
.badges { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0; }
.badge {
  font-size: calc(12em / 14); padding: 1px 8px; border: 1px solid var(--border); border-radius: 4px;
}
.close {
  margin-top: 4px; padding: 3px 10px; background: transparent;
  border: 1px solid var(--border); border-radius: 4px;
}

.nutrition { border-collapse: collapse; width: 100%; font-size: calc(13em / 14); }
.nutrition th, .nutrition td {
  padding: 3px 6px; border-bottom: 1px solid var(--border); text-align: right;
}
.nutrition th[scope="row"] { text-align: left; font-weight: 400; }
.nutrition th[scope="row"].sub { padding-left: 18px; }
.nutrition thead th { font-weight: 600; }
.hsr { margin-top: 6px; }
.footer { margin-top: 12px; font-size: calc(12em / 14); color: var(--muted); }

@media (prefers-reduced-motion: reduce) {
  .panel *, .panel *::before, .panel *::after { transition: none !important; animation: none !important; }
}
/* Windows High Contrast and other forced-colour modes: keep shapes and tags visible. */
@media (forced-colors: active) {
  .shape { fill: CanvasText; stroke: CanvasText; }
  .chip-grey .shape { fill: none; }
  .additive { border-bottom-color: LinkText; }
}
`;
