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

/**
 * Interactive content a focusable badge must not sit inside (WCAG 4.1.2, nested interactive
 * content): a product link or a button around the place the rules put the badge.
 */
const CONTROL = 'a[href], button, [role="link"], [role="button"]';
const DESC_PREFIX = 'foodish-badge-desc-';
let descCount = 0;

interface TipControls {
  show: () => void;
  hide: () => void;
}
const tips = new WeakMap<HTMLElement, TipControls>();

/** A badge that describes the control it sits in, instead of being focusable itself. */
interface Described {
  control: Element;
  desc: HTMLElement;
  abort: AbortController;
}
const described = new WeakMap<HTMLElement, Described>();
/** The badge currently describing each control, so a replacement badge takes over cleanly. */
const describing = new WeakMap<Element, HTMLElement>();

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
  const d = described.get(host);
  if (d) d.desc.textContent = model.ariaLabel;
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
  const controls = attachTip(badge, tip);
  tips.set(host, controls);
  badge.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    badge.classList.add('dismissed');
    controls.hide();
  });
  const reset = () => badge.classList.remove('dismissed');
  badge.addEventListener('blur', reset);
  badge.addEventListener('mouseleave', reset);

  updateBadge(host, model);
  return host;
}

/**
 * Show and hide the line on hover and focus. With the Popover API the line goes in the top
 * layer, so a retailer's image wrapper with overflow: hidden can't clip it; without it, the
 * CSS fallback shows it in place (`.open` covers focus on a surrounding link). The badge is
 * measured only when the line is shown, and the line hides on scroll rather than following
 * the badge.
 */
function attachTip(badge: HTMLElement, tip: HTMLElement): TipControls {
  const popover = typeof tip.showPopover === 'function';
  if (popover) tip.setAttribute('popover', 'manual');
  const view = badge.ownerDocument.defaultView;
  const gap = 4;

  const hide = () => {
    badge.classList.remove('open');
    if (!popover) return;
    view?.removeEventListener('scroll', hide, true);
    if (tip.matches(':popover-open')) tip.hidePopover();
  };
  const show = () => {
    if (badge.classList.contains('dismissed') || !badge.isConnected) return;
    badge.classList.add('open');
    if (!popover) return;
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
  return { show, hide };
}

/**
 * The badge sits inside a link or button: a second focusable control there is nested
 * interactive content, which screen readers announce inconsistently (often as part of the
 * link's name) and which axe flags inside buttons. So the badge stops being focusable and is
 * hidden from the accessibility tree, and its words become the control's accessible
 * description instead (aria-describedby pointing at a hidden text node in the host's light
 * DOM, in the same tree scope as the control, so the IDREF resolves). Keyboard users still see
 * the line: it shows while the control has focus, and Escape hides it.
 */
function describeControl(host: HTMLElement, control: Element): void {
  const { badge } = parts(host);
  badge.removeAttribute('tabindex');
  badge.setAttribute('aria-hidden', 'true');

  const doc = host.ownerDocument;
  const desc = doc.createElement('span');
  desc.id = `${DESC_PREFIX}${++descCount}`;
  desc.hidden = true;
  desc.textContent = badge.getAttribute('aria-label') ?? '';
  host.append(desc);

  // A badge the site removed may have left its id behind; a newer badge replaces it.
  const previous = describing.get(control);
  if (previous && previous !== host) undescribe(previous);
  const ids = (control.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .filter((id) => id && !(id.startsWith(DESC_PREFIX) && !doc.getElementById(id)));
  control.setAttribute('aria-describedby', [...ids, desc.id].join(' '));

  const abort = new AbortController();
  const tip = tips.get(host);
  const { signal } = abort;
  control.addEventListener('focusin', () => tip?.show(), { signal });
  control.addEventListener(
    'focusout',
    () => {
      badge.classList.remove('dismissed');
      if (!badge.matches(':hover')) tip?.hide();
    },
    { signal },
  );
  control.addEventListener(
    'keydown',
    (e) => {
      if ((e as KeyboardEvent).key !== 'Escape') return;
      badge.classList.add('dismissed');
      tip?.hide();
    },
    { signal },
  );
  described.set(host, { control, desc, abort });
  describing.set(control, host);
}

/** Undo describeControl: drop the control's listeners and its reference to this badge. */
function undescribe(host: HTMLElement): void {
  const d = described.get(host);
  if (!d) return;
  d.abort.abort();
  const ids = (d.control.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .filter((id) => id && id !== d.desc.id);
  if (ids.length > 0) d.control.setAttribute('aria-describedby', ids.join(' '));
  else d.control.removeAttribute('aria-describedby');
  if (describing.get(d.control) === host) describing.delete(d.control);
  described.delete(host);
}

/** Remove a badge host, and the description it gave a surrounding link. */
export function removeBadge(host: HTMLElement): void {
  undescribe(host);
  host.remove();
}

/**
 * Insert a badge host for `tile`: at the anchor if one matched, else the tile's top-right.
 *
 * A corner badge is absolutely positioned against the box it is put in, so it never takes
 * part in the tile's flex or grid layout (in Woolworths' flex-column tile an in-flow host
 * collapses to zero width and the badge lands outside the tile). If that box is not
 * positioned, the badge would attach to some outer box instead, so it falls back to an
 * in-flow top-right host (`data-flow`), which works in block and grid tiles.
 *
 * The bundled anchors (both retailers' image wrappers) hold the product link rather than sit
 * in it, so the badge is its own focusable control beside the link. Where a rule, the corner
 * fallback or a site change puts it inside a link or button, it describes that control
 * instead (describeControl): moving it out would break the placement the rule asked for.
 */
export function placeBadge(host: HTMLElement, tile: Element, anchor: BadgePlacement | null): void {
  insert(host, tile, anchor);
  const control = host.parentElement?.closest(CONTROL);
  if (control) describeControl(host, control);
}

function insert(host: HTMLElement, tile: Element, anchor: BadgePlacement | null): void {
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
