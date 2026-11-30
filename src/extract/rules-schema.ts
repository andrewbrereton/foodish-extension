/**
 * Schema of data/extract-rules.json (documented in docs/extract-rules.md).
 *
 * The rules are DATA ONLY: where to look (a JSON path or a CSS selector) and which shipped
 * post-processors to run, from a closed list. There are no conditionals, loops, expressions
 * or arguments, so a remote copy can't change what the extension's code does, only where it
 * reads from (Chrome MV3 remote-code policy, AGENTS.md non-negotiable 3).
 *
 * This file imports nothing but zod, because scripts/validate-data.ts loads it directly with
 * Node's type stripping.
 */
import { z } from 'zod';

/** Rules files this build understands. A file with any other formatVersion is rejected. */
export const RULES_FORMAT_VERSION = 1;

export const PAGE_TYPES = ['product', 'list', 'cart'] as const;
export type PageType = (typeof PAGE_TYPES)[number];

/**
 * Fields the rules can extract. Product pages use the page-level fields; list and cart
 * pages use the item fields, read inside each tile or cart line.
 */
export const FIELD_NAMES = [
  'sku',
  'gtin',
  'name',
  'brand',
  'price',
  'quantity',
  'packSize',
  'servingSize',
  'ingredients',
  'allergensContains',
  'allergensMayContain',
  'nutrition',
  'hsr',
  'categoryPath',
] as const;
export type FieldName = (typeof FIELD_NAMES)[number];

/** Post-processors, in the order listed in `post`. Each is a pure function in post.ts. */
export const POST_PROCESSORS = [
  'trim',
  'number',
  'splitLines',
  'splitComma',
  'lowercase',
  'stripHtml',
  'parseNutritionTable',
  'parsePackSize',
  'lastNumber',
  'splitAllergenStatement',
  'colesNutrition',
  'woolworthsNutrition',
] as const;
export type PostProcessor = (typeof POST_PROCESSORS)[number];

/** Same constraint as RulesVersion in src/contract (duplicated to keep this file zod-only). */
const RulesVersion = z.string().min(1).max(64);

// ── Paths ────────────────────────────────────────────────────────────────────

/**
 * Pick the one array element whose own property `key` is exactly the string `value`
 * (`[title=Ingredients]`). No operators, patterns or case folding: an exact match only.
 */
export interface MatchSegment {
  key: string;
  value: string;
}

/**
 * One step of a data path: an object key, an array index, the `[*]` wildcard or a
 * `[key=value]` element match.
 */
export type PathSegment = string | number | '*' | MatchSegment;

/**
 * Parse a data path: dotted keys, `[n]` indexes, `["quoted key"]`, `[key=value]` element
 * matches and at most one `[*]`. Examples: `offers.price`, `items[*].sku`,
 * `["@graph"][0].name`, `additionalInfo[title=Ingredients].description`. Returns null if
 * the path is not valid.
 */
export function parsePath(path: string): PathSegment[] | null {
  const segments: PathSegment[] = [];
  let i = 0;
  let wildcards = 0;
  const key = /^[A-Za-z0-9_$@-]+/;
  while (i < path.length) {
    if (path[i] === '[') {
      const rest = path.slice(i);
      const m =
        /^\[(?:(\d{1,6})|(\*)|"([^"\\]{1,100})"|([A-Za-z0-9_$@-]{1,64})=([A-Za-z0-9 _&/().,'%+-]{1,100}))\]/.exec(
          rest,
        );
      if (!m) return null;
      if (m[1] !== undefined) segments.push(Number(m[1]));
      else if (m[2] !== undefined) {
        segments.push('*');
        wildcards++;
      } else if (m[4] !== undefined) segments.push({ key: m[4], value: m[5] as string });
      else segments.push(m[3] as string);
      i += m[0].length;
    } else {
      if (segments.length > 0) {
        if (path[i] !== '.') return null;
        i++;
      }
      const m = key.exec(path.slice(i));
      if (!m) return null;
      segments.push(m[0]);
      i += m[0].length;
    }
  }
  if (segments.length === 0 || wildcards > 1) return null;
  return segments;
}

const DataPath = z
  .string()
  .min(1)
  .max(300)
  .refine((p) => parsePath(p) !== null, {
    message: 'invalid path: use dotted keys, [n], ["key"], [key=value] and at most one [*]',
  });

// ── Alternatives ─────────────────────────────────────────────────────────────

const common = {
  post: z.array(z.enum(POST_PROCESSORS)).max(4).default([]),
  /** False until someone has checked the rule against a live page. Informational only. */
  verified: z.boolean().default(false),
  /** Free-text note for maintainers. Never read by code. */
  note: z.string().max(300).optional(),
};

/** A path into the page's schema.org Product (from `<script type="application/ld+json">`). */
const JsonLdAlternative = z.strictObject({
  source: z.literal('jsonld'),
  path: DataPath,
  ...common,
});

const ScriptId = z.string().regex(/^[A-Za-z_][A-Za-z0-9_:.-]{0,99}$/);
const ScriptType = z.string().regex(/^[a-z0-9.+-]{1,50}\/[a-z0-9.+-]{1,50}$/);

/**
 * A path into a JSON blob embedded in a `<script>` element, picked by id or by type. With
 * scriptType, every matching script is tried in document order until the path resolves.
 */
const ScriptAlternative = z
  .strictObject({
    source: z.literal('script'),
    scriptId: ScriptId.optional(),
    scriptType: ScriptType.optional(),
    path: DataPath,
    ...common,
  })
  .refine((a) => (a.scriptId === undefined) !== (a.scriptType === undefined), {
    message: 'give exactly one of scriptId or scriptType',
  });

const DomRead = z.union([
  z.literal('text'),
  z.literal('html'),
  z.strictObject({
    attr: z
      .string()
      .regex(/^[a-zA-Z_:][a-zA-Z0-9_.:-]{0,63}$/)
      .refine((a) => !/^on/i.test(a), 'event-handler attributes are not readable'),
  }),
]);

/** A CSS selector plus what to read: text, inner HTML or one attribute. */
const DomAlternative = z.strictObject({
  source: z.literal('dom'),
  selector: z.string().min(1).max(300),
  read: DomRead.default('text'),
  /** Read every match (an array) instead of the first. */
  all: z.boolean().default(false),
  ...common,
});

export const Alternative = z.union([JsonLdAlternative, ScriptAlternative, DomAlternative]);
export type Alternative = z.infer<typeof Alternative>;
export type DomAlternative = z.infer<typeof DomAlternative>;

// ── File ─────────────────────────────────────────────────────────────────────

/** Ordered alternatives per field; the first one that yields a valid value wins. */
const FieldRules = z.partialRecord(z.enum(FIELD_NAMES), z.array(Alternative).min(1).max(8));

/**
 * Where an embedded script states which product it describes (e.g. `__NEXT_DATA__` →
 * `props.pageProps.product.id`). Next.js leaves that script unchanged after a client-side
 * navigation while the ld+json moves on to the new product, so a `script` alternative is
 * read only from a script whose identity equals the ld+json sku. A script with no matching
 * identity entry is never read (see docs/extract-rules.md, "Stale script guard").
 */
const ScriptIdentity = z
  .strictObject({
    scriptId: ScriptId.optional(),
    scriptType: ScriptType.optional(),
    path: DataPath,
    note: z.string().max(300).optional(),
  })
  .refine((a) => (a.scriptId === undefined) !== (a.scriptType === undefined), {
    message: 'give exactly one of scriptId or scriptType',
  });
export type ScriptIdentity = z.infer<typeof ScriptIdentity>;

/**
 * Where the product panel goes: a CSS selector near the retailer's product details, and
 * where to put the panel relative to the match. Display only; nothing is read from it.
 */
const PanelAnchor = z.strictObject({
  selector: z.string().min(1).max(300),
  /** after/before: a sibling of the match. first/last: inside the match. */
  position: z.enum(['after', 'before', 'first', 'last']).default('after'),
  verified: common.verified,
  note: common.note,
});
export type PanelAnchor = z.infer<typeof PanelAnchor>;

/**
 * Product pages: page-level fields, plus optional panel anchors (tried in order; if none
 * matches, the panel shows as a tab fixed to the right edge of the window) and the identity
 * of each embedded script (the stale script guard).
 */
const ProductPageRules = z.strictObject({
  fields: FieldRules,
  panelAnchor: z.array(PanelAnchor).min(1).max(8).optional(),
  scriptIdentity: z.array(ScriptIdentity).min(1).max(4).optional(),
});

/**
 * List and cart pages: `items` finds each tile or cart line (DOM only), and `fields` are
 * read inside each item, so they must be DOM alternatives too.
 */
const ItemPageRules = z.strictObject({
  items: z.array(DomAlternative).min(1).max(8),
  fields: z.partialRecord(z.enum(FIELD_NAMES), z.array(DomAlternative).min(1).max(8)),
});

/**
 * List pages also take optional badge anchors: a selector matched *inside each tile*, and
 * where the tile badge goes relative to it (panelAnchor's shape, plus corner positions).
 * Tried in order; if none matches (or the key is absent), the badge sits at the tile's
 * top-right corner. And an optional results container (see ResultsContainer).
 */
const BadgeAnchor = PanelAnchor.extend({
  /**
   * after/before/first/last: an inline badge, as for panelAnchor. top-right/bottom-right: the
   * badge is pinned to that corner of the match, which should be a positioned box (e.g. the
   * tile's image wrapper). If the match is not positioned, top-right is used, in the flow.
   */
  position: z
    .enum(['after', 'before', 'first', 'last', 'top-right', 'bottom-right'])
    .default('after'),
});
export type BadgeAnchor = z.infer<typeof BadgeAnchor>;

/**
 * The element that holds the main results grid, matched on the whole page. The tile badges'
 * MutationObserver watches only this subtree, so carousels or sponsored strips that render
 * before the grid can't capture it. Used only once it contains a tile. Display and scoping
 * only; nothing is read from it.
 */
const ResultsContainer = z.strictObject({
  selector: z.string().min(1).max(300),
  verified: common.verified,
  note: common.note,
});
export type ResultsContainer = z.infer<typeof ResultsContainer>;

const ListPageRules = ItemPageRules.extend({
  badgeAnchor: z.array(BadgeAnchor).min(1).max(8).optional(),
  resultsContainer: z.array(ResultsContainer).min(1).max(8).optional(),
});

const RetailerRules = z.strictObject({
  product: ProductPageRules.optional(),
  list: ListPageRules.optional(),
  cart: ItemPageRules.optional(),
});

export const ExtractRules = z.strictObject({
  formatVersion: z.literal(RULES_FORMAT_VERSION),
  rulesVersion: RulesVersion,
  retailers: z.strictObject({
    coles: RetailerRules.optional(),
    woolworths: RetailerRules.optional(),
  }),
});
export type ExtractRules = z.infer<typeof ExtractRules>;
export type ExtractRulesInput = z.input<typeof ExtractRules>;
