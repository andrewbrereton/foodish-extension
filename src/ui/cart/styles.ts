/**
 * Cart summary CSS. Lives in the shadow root, so retailer styles can't reach it. Text colours
 * meet WCAG AA (4.5:1) on their backgrounds in both schemes.
 */
export const CART_CSS = `
:host { all: initial; display: block; }
.cart {
  --bg: #ffffff;
  --fg: #1f2328;
  --muted: #4b535c;
  --border: #c9ced4;
  --focus: #0b57d0;
  box-sizing: border-box;
  margin: 8px 0;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
  color: var(--fg);
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 13px;
  line-height: 1.45;
}
@media (prefers-color-scheme: dark) {
  .cart { --bg: #1d2125; --fg: #e8eaed; --muted: #b6bcc3; --border: #4b535c; --focus: #8ab4f8; }
}
.cart.floating {
  position: fixed;
  left: 16px;
  bottom: 16px;
  z-index: 2147483000;
  width: min(340px, calc(100vw - 32px));
  max-height: calc(100vh - 32px);
  overflow: auto;
  margin: 0;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.2);
}
p { margin: 0 0 6px; }
.brand { font-weight: 700; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
.headline { font-weight: 600; font-size: 14px; }
.basis, .muted { color: var(--muted); }
h3 { margin: 10px 0 4px; font-size: 13px; }
ul, ol { margin: 0 0 6px; padding-left: 18px; }
li { margin: 2px 0; }
.drivers li, .unknown li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 8px; }
.figure { color: var(--muted); white-space: nowrap; }
.toggle {
  font: inherit;
  color: var(--focus);
  background: none;
  border: 0;
  padding: 2px 0;
  cursor: pointer;
  text-decoration: underline;
}
.toggle:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
[hidden] { display: none !important; }
`;
