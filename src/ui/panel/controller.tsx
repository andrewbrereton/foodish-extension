/**
 * Product panel lifecycle for a content script: on each product page, extract the fields
 * (extract rules), look up the local snapshot record, score, and mount the panel in a shadow
 * root. On SPA navigation the old panel is removed and a new one built; dispose() removes it.
 */
import type { ComponentChild } from 'preact';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import type { ExtractedProduct, FAILURE_FIELDS, Retailer } from '@/src/contract';
import { getContributeEnabled, offerProduct, toExtractedProduct } from '@/src/contribute';
import {
  activeRules,
  applyRules,
  type FieldFailure,
  findPanelAnchor,
  type PageSnapshot,
  type PanelPlacement,
} from '@/src/extract';
import type { ScoreSettings } from '@/src/score';
import { lookupByGtin, lookupBySku } from '@/src/store';
import { loadSettings } from '@/src/store/settings';
import { type FailureEvent, reportFailure } from '@/src/telemetry';
import { mountShadowUi } from '@/src/ui/mount';
import { buildPanelModel, type RecordLookup } from './model';
import { Panel } from './Panel';

// Settings live in src/store/settings.ts; re-exported for existing callers.
export { loadSettings, SETTINGS_STORAGE_KEY } from '@/src/store/settings';

/** Extract-rule fields whose failure is reported, and the telemetry field they count as. */
const REPORTED: Partial<Record<FieldFailure['field'], (typeof FAILURE_FIELDS)[number]>> = {
  name: 'name',
  ingredients: 'ingredients',
  nutrition: 'nutrition',
};

export interface MountedPanel {
  remove(): void;
}

export interface PanelDeps {
  doc: Document;
  lookup: (retailer: Retailer, sku?: string, gtin?: string) => Promise<RecordLookup>;
  getSettings: () => Promise<ScoreSettings>;
  report: (event: FailureEvent) => void;
  /** Hand a complete extraction to the background, which decides whether to contribute. */
  contribute: (product: ExtractedProduct, rulesVersion: string) => void;
  mount: (placement: PanelPlacement | null, render: () => ComponentChild) => Promise<MountedPanel>;
}

export interface ProductPanel {
  /** Call with each page snapshot (startPageWatcher's onPage). */
  update(snapshot: PageSnapshot): Promise<void>;
  dispose(): void;
}

/** The snapshot record for this listing: by SKU, else by GTIN (this retailer's listing only). */
export async function lookupRecord(
  retailer: Retailer,
  sku?: string,
  gtin?: string,
): Promise<RecordLookup> {
  try {
    if (sku) {
      const bySku = await lookupBySku(retailer, sku);
      if (bySku) return bySku;
    }
    if (gtin) {
      const listings = await lookupByGtin(gtin);
      return listings.find((r) => r.key.startsWith(`${retailer}:`)) ?? null;
    }
    return null;
  } catch {
    return 'unavailable';
  }
}

export function createProductPanel(
  ctx: ContentScriptContext,
  retailer: Retailer,
  overrides: Partial<PanelDeps> = {},
): ProductPanel {
  const deps: PanelDeps = {
    doc: document,
    lookup: lookupRecord,
    getSettings: loadSettings,
    report: (event) => void reportFailure(event),
    // Checked here too, so nothing crosses to the background while contribution is off.
    contribute: (product, rulesVersion) =>
      void getContributeEnabled().then((on) =>
        on ? offerProduct(product, rulesVersion) : undefined,
      ),
    mount: (placement, render) =>
      mountShadowUi(ctx, {
        name: 'foodish-panel',
        anchor: placement?.element ?? document.body,
        append: placement?.position ?? 'last',
        render,
      }),
    ...overrides,
  };

  let generation = 0;
  let current: MountedPanel | null = null;
  const clear = () => {
    current?.remove();
    current = null;
  };

  return {
    async update(snapshot) {
      const gen = ++generation;
      clear();
      if (snapshot.page?.retailer !== retailer || snapshot.page.pageType !== 'product') return;

      const extraction = applyRules(deps.doc, retailer, 'product');
      const { fields, failures } = extraction;
      for (const f of failures) {
        const field = REPORTED[f.field];
        if (field && f.reason !== 'no-rules') deps.report({ retailer, pageType: 'product', field });
      }
      const sku = fields.sku ?? snapshot.identity?.sku;
      const gtin = fields.gtin ?? snapshot.identity?.gtin;
      if (!sku && !gtin) deps.report({ retailer, pageType: 'product', field: 'identity' });
      // Partial or failed extractions are never contributed (toExtractedProduct gives null).
      const product = toExtractedProduct(retailer, extraction, snapshot.identity);
      if (product) deps.contribute(product, activeRules().version);

      const [record, settings] = await Promise.all([
        deps.lookup(retailer, sku, gtin),
        deps.getSettings(),
      ]);
      if (gen !== generation) return;

      const model = buildPanelModel({ ...fields, sku, gtin }, record, settings);
      const placement = findPanelAnchor(deps.doc, retailer);
      const ui = await deps.mount(placement, () => (
        <Panel model={model} floating={placement === null} />
      ));
      if (gen !== generation) {
        ui.remove();
        return;
      }
      current = ui;
    },
    dispose() {
      generation++;
      clear();
    },
  };
}
