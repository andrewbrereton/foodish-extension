/**
 * The product page panel (issue #13). Renders inside a shadow root (see controller.tsx).
 *
 * Every string from the page or from remote data is rendered as a text node, never parsed as
 * markup (AGENTS.md non-negotiable 6; tests/ui/panel.test.tsx checks src/ui for HTML setters).
 * Colour never carries meaning alone: the colour chip has a shape and a text label, additives
 * and UPF markers have visible text tags.
 */
import { type ComponentChild, Fragment } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Nutrients } from '@/src/contract';
import type { AdditiveRef, IngredientToken } from '@/src/parse';
import type { Colour } from '@/src/score';
import {
  additiveUrl,
  EVIDENCE_WORDS,
  FOOTER,
  formatNumber,
  formatQuantity,
  NOT_YET_ASSESSED,
  novaWords,
  REGULATORS,
  REGULATORY_WORDS,
  SOURCES_NOTE,
  statusText,
  unassessedText,
  watchlistAlert,
  watchlistCount,
} from './copy';
import type { IngredientsView, PanelModel } from './model';
import { PANEL_CSS } from './styles';

export interface PanelProps {
  model: PanelModel;
  /** True when no anchor matched: a tab fixed to the right edge, collapsed at first. */
  floating?: boolean;
}

interface OpenCard {
  additive: AdditiveRef;
  /** The token text as printed, for an additive with no evidence entry. */
  text: string;
  /** Position of the trigger in the token tree ("0.2"), to give focus back on close. */
  trigger: string;
}

export function Panel({ model, floating = false }: PanelProps) {
  const [open, setOpen] = useState(!floating);
  const [card, setCard] = useState<OpenCard | null>(null);
  const root = useRef<HTMLElement>(null);
  const refocus = useRef<string | null>(null);
  const [announcement, setAnnouncement] = useState('');

  // Announce the result once the panel is in the page. A live region is only read out when its
  // content changes after it is rendered, so it starts empty and is filled on the next frame.
  useEffect(() => {
    const id = requestAnimationFrame(() => setAnnouncement(announceText(model)));
    return () => cancelAnimationFrame(id);
  }, [model]);

  // After the card closes, give focus back to the additive that opened it.
  useEffect(() => {
    if (card || refocus.current === null) return;
    const path = refocus.current;
    refocus.current = null;
    root.current?.querySelector<HTMLButtonElement>(`button[data-path="${path}"]`)?.focus();
  }, [card]);

  const closeCard = () => {
    if (!card) return;
    refocus.current = card.trigger;
    setCard(null);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && card) {
      e.preventDefault();
      e.stopPropagation();
      closeCard();
    }
  };

  return (
    <section
      ref={root}
      class={`panel${floating ? ' floating' : ''}${open ? ' open' : ''}`}
      aria-label="Foodish"
      onKeyDown={onKeyDown}
      {...extractionMarkers(model)}
    >
      <style>{PANEL_CSS}</style>
      <h2 class="heading">
        <button
          type="button"
          class="toggle"
          aria-expanded={open}
          aria-controls="foodish-panel-body"
          onClick={() => setOpen(!open)}
        >
          <span class="brand">Foodish</span>
          <span class="summary">
            <span class="nova">{novaWords(model.nova)}</span>
            <ColourChip colour={model.colour.colour} label={model.colour.label} />
            <span class="status">{statusText(model.status)}</span>
            {model.unassessed.length > 0 && (
              <span class="unassessed">{unassessedText(model.unassessed.length)}</span>
            )}
          </span>
          <span class="chevron" aria-hidden="true" />
        </button>
      </h2>
      <p class="sr-only" role="status">
        {announcement}
      </p>
      <div id="foodish-panel-body" class="body" hidden={!open}>
        {(model.watchlist.length > 0 || model.watchlistUnchecked) && (
          <ul class="alerts" aria-label="Watch-list">
            {model.watchlist.map((a) => (
              <li key={a.ins} class="alert">
                <span class="alert-mark" aria-hidden="true">
                  !
                </span>
                {watchlistAlert(a)}
              </li>
            ))}
            {model.watchlistUnchecked && (
              <li class="alert unchecked">
                <span class="alert-mark" aria-hidden="true">
                  ?
                </span>
                Your watch-list could not be checked: the ingredient list is unavailable.
              </li>
            )}
          </ul>
        )}

        <h3>Ingredients</h3>
        <Ingredients
          view={model.ingredients}
          novaKnown={model.nova.group !== null}
          openPath={card?.trigger}
          onAdditive={(additive, text, trigger) =>
            setCard(card?.trigger === trigger ? null : { additive, text, trigger })
          }
        />
        {card && <AdditiveCard card={card} onClose={closeCard} />}

        <h3>Nutrition</h3>
        <NutritionTable model={model} />

        <p class="footer">{FOOTER}</p>
      </div>
    </section>
  );
}

/**
 * What was extracted, as data attributes on the panel's root, for the live canary in the
 * private web repo (Playwright reads them through the open shadow root). Identity and states
 * only, never page text, and nothing is sent anywhere. Treat the names and values as a stable
 * interface: renaming one breaks the canary.
 */
export function extractionMarkers(model: PanelModel): Record<string, string> {
  const { nutrition } = model;
  const per100 = nutrition
    ? Object.values(nutrition.per100).filter((v) => v !== null && v !== undefined).length
    : 0;
  const markers: Record<string, string> = {
    'data-foodish-name': model.name ? 'found' : 'missing',
    'data-foodish-ingredients': model.ingredients.kind,
    'data-foodish-nutrition': nutrition ? nutrition.basis : 'missing',
    'data-foodish-nutrition-per100': String(per100),
  };
  if (model.sku) markers['data-foodish-sku'] = model.sku;
  if (model.gtin) markers['data-foodish-gtin'] = model.gtin;
  return markers;
}

/** "Foodish: Ultra-processed (NOVA 4). No flagged additives. Unconfirmed." */
export function announceText(model: PanelModel): string {
  const parts = [novaWords(model.nova), model.colour.label, statusText(model.status)];
  if (model.unassessed.length > 0) parts.push(unassessedText(model.unassessed.length));
  if (model.watchlist.length > 0) parts.push(watchlistCount(model.watchlist.length));
  return `Foodish: ${parts.join('. ')}.`;
}

// ── Header ───────────────────────────────────────────────────────────────────

/** A distinct shape per colour, so the chip reads without colour vision. */
function Shape({ colour }: { colour: Colour }) {
  switch (colour) {
    case 'green':
      return <circle cx="6" cy="6" r="5" />;
    case 'amber':
      return <polygon points="6,0.5 11.5,11 0.5,11" />;
    case 'red':
      return <polygon points="6,0.5 11.5,6 6,11.5 0.5,6" />;
    case 'grey':
      return <circle cx="6" cy="6" r="4" fill="none" stroke-width="2" stroke-dasharray="2 1.5" />;
  }
}

export function ColourChip({ colour, label }: { colour: Colour; label: string }) {
  return (
    <span class={`chip chip-${colour}`} data-colour={colour}>
      <svg class="shape" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
        <Shape colour={colour} />
      </svg>
      <span>{label}</span>
    </span>
  );
}

// ── Ingredients ──────────────────────────────────────────────────────────────

interface TokenProps {
  /** Path of the additive whose card is open. */
  openPath: string | undefined;
  onAdditive: (additive: AdditiveRef, text: string, trigger: string) => void;
}

function Ingredients({
  view,
  novaKnown,
  ...rest
}: { view: IngredientsView; novaKnown: boolean } & TokenProps) {
  // A fresh-category product can have a processing level without a list (NOVA 1 by category).
  const unknownLevel = novaKnown ? '' : ' Processing level unknown.';
  if (view.kind === 'missing') {
    return <p class="unknown">Ingredients not found on this page.{unknownLevel}</p>;
  }
  if (view.kind === 'unparsed') {
    return (
      <>
        <p class="unknown">Foodish could not read this ingredient list.{unknownLevel}</p>
        <p class="ingredients raw">{view.raw}</p>
      </>
    );
  }
  return (
    <>
      <p class="ingredients">
        <TokenList tokens={view.tokens} path="" {...rest} />
      </p>
      <p class="legend">
        <span class="tag tag-additive">INS</span> additive (select for details){' '}
        <span class="tag tag-upf">UPF</span> ultra-processed marker
      </p>
    </>
  );
}

function TokenList({
  tokens,
  path,
  ...rest
}: { tokens: IngredientToken[]; path: string } & TokenProps) {
  return (
    <>
      {tokens.map((t, i) => (
        <Fragment key={i}>
          {i > 0 && ', '}
          <Token token={t} path={path ? `${path}.${i}` : String(i)} {...rest} />
        </Fragment>
      ))}
    </>
  );
}

function Token({
  token,
  path,
  openPath,
  onAdditive,
}: { token: IngredientToken; path: string } & TokenProps) {
  const percent = token.percent !== undefined ? ` ${formatNumber(token.percent)}%` : '';
  const upf = token.novaMarker?.group === 4;
  const upfTag = upf && (
    <span class="tag tag-upf">
      UPF<span class="sr-only"> (ultra-processed marker)</span>
    </span>
  );

  let label: ComponentChild;
  if (token.additive) {
    const additive = token.additive;
    label = (
      <button
        type="button"
        class={`additive${upf ? ' upf' : ''}`}
        data-path={path}
        aria-expanded={openPath === path}
        onClick={() => onAdditive(additive, token.text, path)}
      >
        {token.text}
        <span class="tag tag-additive">
          <span class="sr-only">additive </span>
          {additive.declaredAs === 'number' ? 'INS' : additive.ins}
        </span>
        {!additive.entry && <span class="tag tag-unassessed">{NOT_YET_ASSESSED}</span>}
        {upfTag}
      </button>
    );
  } else if (token.unresolvedAdditive) {
    // Named like an additive but with no entry (#68): no INS number, so no card to open.
    label = (
      <span>
        {token.text}
        <span class="tag tag-unassessed">{NOT_YET_ASSESSED}</span>
      </span>
    );
  } else if (upf) {
    label = (
      <mark class="upf">
        {token.text}
        {upfTag}
      </mark>
    );
  } else {
    label = token.text;
  }

  return (
    <span class="token">
      {label}
      {percent}
      {token.children && token.children.length > 0 && (
        <>
          {' ('}
          <TokenList
            tokens={token.children}
            path={path}
            openPath={openPath}
            onAdditive={onAdditive}
          />
          {')'}
        </>
      )}
    </span>
  );
}

// ── Additive card ────────────────────────────────────────────────────────────

function AdditiveCard({ card, onClose }: { card: OpenCard; onClose: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  const { additive } = card;
  const entry = additive.entry;

  // Move focus into the card when it opens, so keyboard users land on it.
  useEffect(() => {
    title.current?.focus();
  }, [card.trigger]);

  return (
    <section class="card" aria-labelledby="foodish-card-title">
      <h4 id="foodish-card-title" ref={title} tabIndex={-1}>
        {entry?.names[0] ?? card.text} <span class="ins">INS {additive.ins}</span>
      </h4>
      {entry ? (
        <>
          <p>
            <span class="label">Function: </span>
            {entry.function}
          </p>
          <p>
            <span class="label">Evidence level {entry.evidence_level} of 3: </span>
            {EVIDENCE_WORDS[entry.evidence_level]}
          </p>
          <ul class="badges" aria-label="Regulatory status">
            {REGULATORS.map(([key, name]) => {
              const status = entry.regulatory[key].status;
              const words = REGULATORY_WORDS[status];
              return (
                <li key={key} class={`badge badge-${status}`}>
                  <span aria-hidden="true">{words.symbol} </span>
                  {name}: {words.text}
                </li>
              );
            })}
            {entry.iarc && <li class="badge badge-iarc">IARC Group {entry.iarc.group}</li>}
          </ul>
          <p>
            <a href={additiveUrl(additive.ins)} target="_blank" rel="noopener noreferrer">
              Read more about INS {additive.ins} on foodish.fyi
            </a>
          </p>
          <p class="sources">{SOURCES_NOTE}</p>
        </>
      ) : (
        <p class="unknown">
          <span class="label">{NOT_YET_ASSESSED}. </span>
          Foodish has no evidence entry for this additive yet, so it does not affect the colour.
        </p>
      )}
      <button type="button" class="close" onClick={onClose}>
        Close<span class="sr-only"> additive details</span>
      </button>
    </section>
  );
}

// ── Nutrition ────────────────────────────────────────────────────────────────

const ROWS: { key: keyof Nutrients; label: string; unit: string; sub?: boolean }[] = [
  { key: 'energyKj', label: 'Energy', unit: 'kJ' },
  { key: 'proteinG', label: 'Protein', unit: 'g' },
  { key: 'fatTotalG', label: 'Fat, total', unit: 'g' },
  { key: 'fatSaturatedG', label: 'Saturated', unit: 'g', sub: true },
  { key: 'carbohydrateG', label: 'Carbohydrate', unit: 'g' },
  { key: 'sugarsG', label: 'Sugars', unit: 'g', sub: true },
  { key: 'dietaryFibreG', label: 'Dietary fibre', unit: 'g' },
  { key: 'sodiumMg', label: 'Sodium', unit: 'mg' },
];

function Cell({ value, unit }: { value: number | null | undefined; unit: string }) {
  if (value === null || value === undefined) {
    return (
      <td class="na">
        <span aria-hidden="true">–</span>
        <span class="sr-only">not stated</span>
      </td>
    );
  }
  return (
    <td>
      {formatNumber(value)} {unit}
    </td>
  );
}

function NutritionTable({ model }: { model: PanelModel }) {
  const { nutrition, servingSize, hsr } = model;
  const hsrLine = hsr !== null && (
    <p class="hsr">
      Health Star Rating: {formatNumber(hsr)} out of 5 <span aria-hidden="true">★</span>
    </p>
  );
  if (!nutrition) {
    return (
      <>
        <p class="unknown">Nutrition information not found on this page.</p>
        {hsrLine}
      </>
    );
  }
  const basis = nutrition.basis === '100mL' ? 'Per 100 mL' : 'Per 100 g';
  const perServe = nutrition.perServe;
  const rows = ROWS.filter(
    (r) =>
      r.key !== 'dietaryFibreG' || nutrition.per100[r.key] != null || perServe?.[r.key] != null,
  );
  return (
    <>
      <table class="nutrition">
        <thead>
          <tr>
            <th scope="col">
              <span class="sr-only">Nutrient</span>
            </th>
            <th scope="col">{basis}</th>
            {perServe && (
              <th scope="col">Per serve{servingSize ? ` (${formatQuantity(servingSize)})` : ''}</th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row" class={r.sub ? 'sub' : undefined}>
                {r.label}
              </th>
              <Cell value={nutrition.per100[r.key]} unit={r.unit} />
              {perServe && <Cell value={perServe[r.key]} unit={r.unit} />}
            </tr>
          ))}
        </tbody>
      </table>
      {hsrLine}
    </>
  );
}
