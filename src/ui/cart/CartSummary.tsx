/**
 * The cart summary (issue #21). Renders inside a shadow root (see controller.tsx), docked in
 * the retailer's cart drawer or as a floating card.
 *
 * Product names come from the page and are rendered as text nodes only (non-negotiable 6).
 * Nothing relies on colour: every figure is a sentence.
 */
import { useState } from 'preact/hooks';
import {
  formatGrams,
  formatKj,
  formatMoney,
  formatShare,
  headline,
  NOT_ENOUGH_FOR_SHARES,
  PRIVACY_NOTE,
  plural,
  UNKNOWN_WORDS,
} from './copy';
import type { CartSummaryModel } from './model';
import { CART_CSS } from './styles';

export interface CartSummaryProps {
  model: CartSummaryModel;
  /** True when no anchor matched: a card fixed to the corner of the window. */
  floating?: boolean;
}

const BODY_ID = 'foodish-cart-body';

export function CartSummary({ model, floating = false }: CartSummaryProps) {
  const [open, setOpen] = useState(false);
  const { metrics: m, skippedCount } = model;
  const n = m.nutrients;
  // No precise figure when most lines are unknown (MIN_KNOWN_LINE_SHARE).
  const share = m.enoughData ? m.energy.share : null;

  return (
    <section
      class={`cart${floating ? ' floating' : ''}`}
      aria-label="Foodish trolley summary"
      data-share={share === null ? 'unknown' : String(Math.round(share * 100))}
    >
      <style>{CART_CSS}</style>
      <p class="brand">Foodish</p>
      <p class="headline">{headline(share)}</p>
      <p class="basis">
        {share === null
          ? `${m.knownCount} of ${plural(m.lineCount, 'item', 'items')} ${m.knownCount === 1 ? 'has' : 'have'} known data.`
          : `Based on ${m.knownCount} of ${plural(m.lineCount, 'item', 'items')} with known data.`}
        {m.approximateCount > 0 &&
          ` ${plural(m.approximateCount, 'item uses', 'items use')} an approximate pack size.`}
      </p>
      <button
        type="button"
        class="toggle"
        aria-expanded={open}
        aria-controls={BODY_ID}
        onClick={() => setOpen(!open)}
      >
        {open ? 'Hide details' : 'Show details'}
      </button>
      <div id={BODY_ID} class="body" hidden={!open}>
        {/* Below MIN_KNOWN_LINE_SHARE the spend and driver shares are hidden too (#21). */}
        {!m.enoughData && <p class="muted">{NOT_ENOUGH_FOR_SHARES}</p>}
        {m.enoughData && m.spend?.upfShare != null && (
          <p>{`${formatShare(m.spend.upfShare)} of spend on items with known data is on NOVA 4 products.`}</p>
        )}

        <h3>Nutrients in this shop</h3>
        <ul class="nutrients">
          <li>{`Protein: ${formatGrams(n.proteinG.grams)} (${plural(n.proteinG.lines, 'item', 'items')})`}</li>
          <li>{`Fibre: ${formatGrams(n.dietaryFibreG.grams)} (${plural(n.dietaryFibreG.lines, 'item', 'items')})`}</li>
          <li>{`Sugars: ${formatGrams(n.sugarsG.grams)} (${plural(n.sugarsG.lines, 'item', 'items')})`}</li>
        </ul>

        {model.hasWatchlist && (
          <p class="watchlist">
            {m.watchlist.lines === 0
              ? 'No additives from your watch-list found in items with known ingredients.'
              : `${plural(m.watchlist.lines, 'item contains', 'items contain')} additives on your watch-list: ${m.watchlist.labels.join(', ')}.`}
          </p>
        )}

        {m.enoughData && m.drivers.length > 0 && (
          <>
            <h3>Largest NOVA 4 energy contributions</h3>
            <ol class="drivers">
              {m.drivers.map((d) => (
                <li key={d.key}>
                  <span class="name">{d.name}</span>
                  <span class="figure">{`${formatKj(d.kj)} · ${formatShare(d.share)}`}</span>
                </li>
              ))}
            </ol>
          </>
        )}

        {m.unknown.length > 0 && (
          <>
            <h3>{`Not included: ${plural(m.unknown.length, 'item', 'items')}`}</h3>
            {m.spend?.unknownShare != null && (
              <p>{`${formatShare(m.spend.unknownShare)} of spend (${formatMoney(m.spend.total - m.spend.known)}).`}</p>
            )}
            <ul class="unknown">
              {m.unknown.map((u) => (
                <li key={u.key}>
                  <span class="name">{u.name}</span>
                  <span class="figure">{UNKNOWN_WORDS[u.reason]}</span>
                </li>
              ))}
            </ul>
          </>
        )}

        {skippedCount > 0 && (
          <p class="muted">
            {`${plural(skippedCount, 'line', 'lines')} without a quantity (such as unavailable items) ${skippedCount === 1 ? 'is' : 'are'} not counted.`}
          </p>
        )}
        {model.priceIs === null && (
          <p class="muted">
            Spend figures are not shown: Foodish can’t yet tell unit prices from line totals on this
            site.
          </p>
        )}
        <p class="muted">{PRIVACY_NOTE}</p>
      </div>
    </section>
  );
}
