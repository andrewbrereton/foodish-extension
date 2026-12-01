/**
 * Tile badge DOM. Built with createElement and textContent only (non-negotiable 6: never
 * HTML from strings), no Preact: a page can hold a hundred badges, and each is a few static nodes.
 *
 * One small shadow root per badge, rather than one shared overlay positioned over the tiles:
 * a badge inside its tile moves with the tile through layout, scrolling, virtualised lists and
 * re-flows for free, so there is no scroll or resize listener and no getBoundingClientRect
 * read per tile (an overlay would have to re-measure every tile on every scroll frame, forcing
 * layout). Retailer CSS still can't reach it. The cost per badge is one host element and a
 * <style> whose identical text browsers parse once and share.
 */
import type { BadgePlacement } from '@/src/extract';
import type { BadgeModel, BadgeState } from './model';
import { BADGE_CSS } from './styles';

export const BADGE_TAG = 'foodish-badge';
const SVG = 'http://www.w3.org/2000/svg';

/** `corner` is the tile's own top-right corner (no anchor matched). */
export type BadgePosition = BadgePlacement['position'] | 'corner';

/** The `data-placement` a position gets: a pinned corner, or inline in the flow. */
function placementFor(position: BadgePosition): 'top-right' | 'bottom-right' | 'inline' {
  if (position === 'corner' || position === 'top-right') return 'top-right';
  if (position === 'bottom-right') return 'bottom-right';
  return 'inline';
}

/** A distinct shape per state, so a badge reads without colour vision (non-negotiable 7). */
function shapeFor(doc: Document, state: BadgeState): SVGElement {
  const el = (name: string, attrs: Record<string, string>) => {
    const node = doc.createElementNS(SVG, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  };
  switch (state) {
    case 'green':
      return el('circle', { cx: '6', cy: '6', r: '5' });
    case 'amber':
      return el('polygon', { points: '6,0.5 11.5,11 0.5,11' });
    case 'red':
      return el('polygon', { points: '6,0.5 11.5,6 6,11.5 0.5,6' });
    case 'grey':
      return el('rect', { x: '1.5', y: '1.5', width: '9', height: '9', rx: '1' });
    case 'missing':
      return el('circle', { cx: '6', cy: '6', r: '4.5', 'stroke-width': '2' });
  }
}

function parts(host: HTMLElement) {
  const root = host.shadowRoot;
  const badge = root?.querySelector<HTMLElement>('.badge');
  const svg = root?.querySelector('svg');
  const tip = root?.querySelector<HTMLElement>('.tip');
  if (!badge || !svg || !tip) throw new Error('not a Foodish badge');
  return { badge, svg, tip };
}

/** Show a model in an existing badge. */
export function updateBadge(host: HTMLElement, model: BadgeModel): void {
  const { badge, svg, tip } = parts(host);
  badge.dataset.state = model.state;
  badge.setAttribute('aria-label', model.ariaLabel);
  svg.replaceChildren(shapeFor(host.ownerDocument, model.state));
  tip.textContent = model.line;
  host.dataset.state = model.state;
}

/** A detached badge host (with its shadow root) showing `model`. */
export function createBadge(
  doc: Document,
  model: BadgeModel,
  position: BadgePosition,
): HTMLElement {
  const host = doc.createElement(BADGE_TAG);
  host.dataset.placement = placementFor(position);
  const root = host.attachShadow({ mode: 'open' });

  const style = doc.createElement('style');
  style.textContent = BADGE_CSS;

  const badge = doc.createElement('span');
  badge.className = 'badge';
  badge.tabIndex = 0;
  badge.setAttribute('role', 'img');

  const svg = doc.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'shape');
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.setAttribute('width', '12');
  svg.setAttribute('height', '12');
  svg.setAttribute('aria-hidden', 'true');

  // The tooltip repeats the accessible name, so screen readers skip it.
  const tip = doc.createElement('span');
  tip.className = 'tip';
  tip.setAttribute('aria-hidden', 'true');

  badge.append(svg, tip);
  root.append(style, badge);

  // The badge often sits inside the tile's product link: a click on it shouldn't navigate.
  badge.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  // WCAG 1.4.13: hover/focus content can be dismissed without moving focus.
  badge.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') badge.classList.add('dismissed');
  });
  const reset = () => badge.classList.remove('dismissed');
  badge.addEventListener('blur', reset);
  badge.addEventListener('mouseleave', reset);
  attachPopoverTip(badge, tip);

  updateBadge(host, model);
  return host;
}

/**
 * Show the line in the top layer (Popover API) on hover and focus, so a retailer's image
 * wrapper with overflow: hidden can't clip it. Without popover support the CSS fallback
 * shows it in place. The badge is measured only when the line is shown, and the line hides
 * on scroll rather than following the badge.
 */
function attachPopoverTip(badge: HTMLElement, tip: HTMLElement): void {
  if (typeof tip.showPopover !== 'function') return;
  tip.setAttribute('popover', 'manual');
  const view = badge.ownerDocument.defaultView;
  const gap = 4;

  const hide = () => {
    view?.removeEventListener('scroll', hide, true);
    if (tip.matches(':popover-open')) tip.hidePopover();
  };
  const show = () => {
    if (badge.classList.contains('dismissed') || !badge.isConnected) return;
    if (!tip.matches(':popover-open')) tip.showPopover();
    const b = badge.getBoundingClientRect();
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const vw = view?.innerWidth ?? 0;
    const vh = view?.innerHeight ?? 0;
    const left = Math.max(gap, Math.min(b.right - w, vw - w - gap));
    const below = b.bottom + gap;
    const top = below + h > vh - gap ? Math.max(gap, b.top - h - gap) : below;
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
    view?.addEventListener('scroll', hide, { capture: true, passive: true });
  };

  badge.addEventListener('mouseenter', show);
  badge.addEventListener('focus', show);
  badge.addEventListener('mouseleave', () => {
    if (!badge.matches(':focus')) hide();
  });
  badge.addEventListener('blur', () => {
    if (!badge.matches(':hover')) hide();
  });
  badge.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hide();
  });
}

/**
 * Insert a badge host for `tile`: at the anchor if one matched, else the tile's top-right.
 *
 * A corner badge is absolutely positioned against the box it is put in, so it never takes
 * part in the tile's flex or grid layout (in Woolworths' flex-column tile an in-flow host
 * collapses to zero width and the badge lands outside the tile). If that box is not
 * positioned, the badge would attach to some outer box instead, so it falls back to an
 * in-flow top-right host (`data-flow`), which works in block and grid tiles.
 */
export function placeBadge(host: HTMLElement, tile: Element, anchor: BadgePlacement | null): void {
  const position = anchor?.position ?? 'corner';
  const target = anchor?.element ?? tile;
  if (placementFor(position) !== 'inline') {
    const view = target.ownerDocument.defaultView;
    const pos = view?.getComputedStyle(target).position ?? '';
    const positioned = pos !== '' && pos !== 'static';
    if (positioned) delete host.dataset.flow;
    else {
      host.dataset.placement = 'top-right';
      host.dataset.flow = '';
    }
    target.prepend(host);
    return;
  }
  if (position === 'after') target.after(host);
  else if (position === 'before') target.before(host);
  else if (position === 'first') target.prepend(host);
  else target.append(host);
}
