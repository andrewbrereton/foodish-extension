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
  'titleSuffixPackSize',
] as const;
export type PostProcessor = (typeof POST_PROCESSORS)[number];

/**
 * DOM properties a `dom` alternative may read with `read: { kind: 'property', name }`. A closed
 * allow-list of form-control state that has no attribute (a select's chosen value is a
 * property, not an attribute). Never arbitrary: no innerHTML, no functions, no prototype walk.
 */
export const READ_PROPERTIES = ['value', 'selectedIndex', 'checked'] as const;
export type ReadProperty = (typeof READ_PROPERTIES)[number];

/**
 * Cart pages: whether a line's price is the unit price (multiply by quantity) or already the
 * line total. Absent means not confirmed, and the cart summary then shows no spend figures.
 */
export const PRICE_KINDS = ['unit', 'line'] as const;
export type PriceKind = (typeof PRICE_KINDS)[number];

/**
 * Lenient, like the manifest's rules.version: the stricter RulesVersion in src/contract
 * applies to what is sent (`YYYY-MM-DD.N`; a test checks the bundled file against it).
 */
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

// ── Forward compatibility ────────────────────────────────────────────────────

/**
 * Two modes of the same schema (docs/extract-rules.md, "Compatibility"):
 *
 * - `strict` (the bundled file, `pnpm validate:data`): an unknown key, field, source or
 *   post-processor is an error, so typos are caught in CI.
 * - `compatible` (the R2 copy at runtime): a newer file may carry vocabulary this build
 *   doesn't know. Unknown keys at any level are stripped, and an alternative or anchor that
 *   names an unknown source, read kind, post-processor or position is skipped (counted in
 *   `skipped`). Nothing unknown is ever interpreted; everything known is validated as
 *   strictly as before. If skipping empties a list that needs an entry, the file is invalid.
 */
export type RulesMode = 'strict' | 'compatible';

const SOURCES = ['jsonld', 'script', 'dom'];
const READS = ['text', 'html'];
const ANCHOR_POSITIONS = ['after', 'before', 'first', 'last', 'top-right', 'bottom-right'];

/** Entries skipped by the current compatible parse (parsing is synchronous). */
let skippedCount = 0;

/** Whether an entry names vocabulary this build doesn't have (so it is skipped, not read). */
function usesUnknownVocabulary(entry: unknown): boolean {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
  const e = entry as Record<string, unknown>;
  const unknownName = (v: unknown, known: readonly string[]) =>
    typeof v === 'string' && !known.includes(v);
  if (unknownName(e.source, SOURCES) || unknownName(e.position, ANCHOR_POSITIONS)) return true;
  if (Array.isArray(e.post) && e.post.some((p) => unknownName(p, POST_PROCESSORS))) return true;
  const read = e.read;
  if (unknownName(read, READS)) return true;
  if (!read || typeof read !== 'object' || Array.isArray(read)) return false;
  if ('attr' in read) return false;
  const r = read as Record<string, unknown>;
  // A property read is known only for a property on the allow-list.
  return !(r.kind === 'property' && !unknownName(r.name, READ_PROPERTIES));
}

function dropUnknownEntries(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  const kept = value.filter((entry) => !usesUnknownVocabulary(entry));
  skippedCount += value.length - kept.length;
  return kept;
}

/** Drop record keys this build doesn't know (fields added by a later release). */
function dropUnknownKeys(known: readonly string[]) {
  return (value: unknown): unknown => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).filter(([k]) => known.includes(k)));
  };
}

/** Dotted numeric version, as in manifest.json (`1`, `1.4`, `1.4.2`, `1.4.2.7`). */
export const ExtVersion = z.string().regex(/^\d{1,9}(\.\d{1,9}){0,3}$/);

/** Compare two ExtVersion strings numerically; missing parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 4; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

function buildSchema(mode: RulesMode) {
  const compatible = mode === 'compatible';
  // Same output type either way; compatible strips unknown keys instead of rejecting them.
  const obj = (compatible ? z.object : z.strictObject) as typeof z.strictObject;
  /** An array of entries; in compatible mode, entries with unknown vocabulary are skipped. */
  const entries = <T extends z.ZodType>(item: T, max: number) => {
    const arr = z.array(item).min(1).max(max);
    return compatible ? (z.preprocess(dropUnknownEntries, arr) as unknown as typeof arr) : arr;
  };
  const fieldRecord = <T extends z.ZodType>(alt: T) => {
    const rec = z.partialRecord(z.enum(FIELD_NAMES), entries(alt, 8));
    return compatible
      ? (z.preprocess(dropUnknownKeys(FIELD_NAMES), rec) as unknown as typeof rec)
      : rec;
  };

  // ── Alternatives ───────────────────────────────────────────────────────────

  const common = {
    post: z.array(z.enum(POST_PROCESSORS)).max(4).default([]),
    /** False until someone has checked the rule against a live page. Informational only. */
    verified: z.boolean().default(false),
    /** Free-text note for maintainers. Never read by code. */
    note: z.string().max(300).optional(),
  };

  /** A path into the page's schema.org Product (from `<script type="application/ld+json">`). */
  const JsonLdAlternative = obj({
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
  const ScriptAlternative = obj({
    source: z.literal('script'),
    scriptId: ScriptId.optional(),
    scriptType: ScriptType.optional(),
    path: DataPath,
    ...common,
  }).refine((a) => (a.scriptId === undefined) !== (a.scriptType === undefined), {
    message: 'give exactly one of scriptId or scriptType',
  });

  const DomRead = z.union([
    z.literal('text'),
    z.literal('html'),
    obj({
      attr: z
        .string()
        .regex(/^[a-zA-Z_:][a-zA-Z0-9_.:-]{0,63}$/)
        .refine((a) => !/^on/i.test(a), 'event-handler attributes are not readable'),
    }),
    /** A DOM property from the READ_PROPERTIES allow-list (a select's chosen `value`). */
    obj({
      kind: z.literal('property'),
      name: z.enum(READ_PROPERTIES),
    }),
  ]);

  /** A CSS selector plus what to read: text, inner HTML or one attribute. */
  const DomAlternative = obj({
    source: z.literal('dom'),
    selector: z.string().min(1).max(300),
    read: DomRead.default('text'),
    /** Read every match (an array) instead of the first. */
    all: z.boolean().default(false),
    ...common,
  });

  const Alternative = z.union([JsonLdAlternative, ScriptAlternative, DomAlternative]);

  // ── File ───────────────────────────────────────────────────────────────────

  /**
   * Where an embedded script states which product it describes (e.g. `__NEXT_DATA__` →
   * `props.pageProps.product.id`). Next.js leaves that script unchanged after a client-side
   * navigation while the ld+json moves on to the new product, so a `script` alternative is
   * read only from a script whose identity equals the ld+json sku. A script with no matching
   * identity entry is never read (see docs/extract-rules.md, "Stale script guard").
   */
  const ScriptIdentity = obj({
    scriptId: ScriptId.optional(),
    scriptType: ScriptType.optional(),
    path: DataPath,
    note: z.string().max(300).optional(),
  }).refine((a) => (a.scriptId === undefined) !== (a.scriptType === undefined), {
    message: 'give exactly one of scriptId or scriptType',
  });

  /**
   * Where the product panel goes: a CSS selector near the retailer's product details, and
   * where to put the panel relative to the match. Display only; nothing is read from it.
   */
  const PanelAnchor = obj({
    selector: z.string().min(1).max(300),
    /** after/before: a sibling of the match. first/last: inside the match. */
    position: z.enum(['after', 'before', 'first', 'last']).default('after'),
    verified: common.verified,
    note: common.note,
  });

  /**
   * Product pages: page-level fields, plus optional panel anchors (tried in order; if none
   * matches, the panel shows as a tab fixed to the right edge of the window) and the identity
   * of each embedded script (the stale script guard).
   */
  const ProductPageRules = obj({
    fields: fieldRecord(Alternative),
    panelAnchor: entries(PanelAnchor, 8).optional(),
    scriptIdentity: entries(ScriptIdentity, 4).optional(),
  });

  /**
   * List and cart pages: `items` finds each tile or cart line (DOM only), and `fields` are
   * read inside each item, so they must be DOM alternatives too.
   */
  const ItemPageRules = obj({
    items: entries(DomAlternative, 8),
    fields: fieldRecord(DomAlternative),
  });

  /**
   * List pages also take optional badge anchors: a selector matched *inside each tile*, and
   * where the tile badge goes relative to it (panelAnchor's shape, plus corner positions).
   * Tried in order; if none matches (or the key is absent), the badge sits at the tile's
   * top-right corner. And an optional results container (see ResultsContainer).
   */
  const BadgeAnchor = PanelAnchor.extend({
    /**
     * after/before/first/last: an inline badge, as for panelAnchor. top-right/bottom-right:
     * the badge is pinned to that corner of the match, which should be a positioned box (e.g.
     * the tile's image wrapper). If the match is not positioned, top-right is used, in the flow.
     */
    position: z
      .enum(['after', 'before', 'first', 'last', 'top-right', 'bottom-right'])
      .default('after'),
  });

  /**
   * The element that holds the main results grid, matched on the whole page. The tile badges'
   * MutationObserver watches only this subtree, so carousels or sponsored strips that render
   * before the grid can't capture it. Used only once it contains a tile. Display and scoping
   * only; nothing is read from it.
   */
  const ResultsContainer = obj({
    selector: z.string().min(1).max(300),
    verified: common.verified,
    note: common.note,
  });

  const ListPageRules = ItemPageRules.extend({
    badgeAnchor: entries(BadgeAnchor, 8).optional(),
    resultsContainer: entries(ResultsContainer, 8).optional(),
  });

  /** An unknown priceIs value (from a later release) reads as absent: spend stays hidden. */
  const priceIs = z.enum(PRICE_KINDS).optional();

  /**
   * Cart pages also take: `cartRoot`, the element that holds the cart lines, matched on the
   * whole page (the Coles trolley is a drawer that exists only while open, so the summary
   * watches for it to appear and disappear); `cartSummaryAnchor`, where the summary docks
   * (panelAnchor's shape, matched inside the cart root first, then the page; with none, a
   * floating card); and `priceIs`, whether a line's price is the unit price or the line total.
   */
  const CartPageRules = ItemPageRules.extend({
    cartRoot: entries(ResultsContainer, 8).optional(),
    cartSummaryAnchor: entries(PanelAnchor, 8).optional(),
    priceIs: compatible
      ? (z.preprocess(
          (v) => ((PRICE_KINDS as readonly unknown[]).includes(v) ? v : undefined),
          priceIs,
        ) as unknown as typeof priceIs)
      : priceIs,
  });

  const RetailerRules = obj({
    product: ProductPageRules.optional(),
    list: ListPageRules.optional(),
    cart: CartPageRules.optional(),
  });

  const ExtractRules = obj({
    formatVersion: z.literal(RULES_FORMAT_VERSION),
    rulesVersion: RulesVersion,
    /**
     * The oldest extension version these rules work with. An older build keeps its bundled
     * rules: for the rare change that can't be expressed by addition alone.
     */
    minExtVersion: ExtVersion.optional(),
    retailers: obj({
      coles: RetailerRules.optional(),
      woolworths: RetailerRules.optional(),
    }),
  });

  return {
    Alternative,
    DomAlternative,
    PanelAnchor,
    BadgeAnchor,
    ResultsContainer,
    ScriptIdentity,
    ExtractRules,
  };
}

const strict = buildSchema('strict');
const compatible = buildSchema('compatible');

export const Alternative = strict.Alternative;
export type Alternative = z.infer<typeof Alternative>;
export type DomAlternative = z.infer<typeof strict.DomAlternative>;
export type ScriptIdentity = z.infer<typeof strict.ScriptIdentity>;
export type PanelAnchor = z.infer<typeof strict.PanelAnchor>;
export type BadgeAnchor = z.infer<typeof strict.BadgeAnchor>;
export type ResultsContainer = z.infer<typeof strict.ResultsContainer>;

/** The strict schema: the bundled file and `pnpm validate:data`. */
export const ExtractRules = strict.ExtractRules;
export type ExtractRules = z.infer<typeof ExtractRules>;
export type ExtractRulesInput = z.input<typeof ExtractRules>;

export type ParsedRules =
  | { success: true; data: ExtractRules; skipped: number }
  | { success: false; error: z.ZodError; skipped: number };

/**
 * Validate a rules file. `compatible` (for the remote copy) strips unknown keys and skips
 * entries with unknown vocabulary, returning how many entries were skipped.
 */
export function parseRules(data: unknown, mode: RulesMode): ParsedRules {
  skippedCount = 0;
  const parsed = (mode === 'strict' ? strict : compatible).ExtractRules.safeParse(data);
  const skipped = skippedCount;
  skippedCount = 0;
  return parsed.success
    ? { success: true, data: parsed.data as ExtractRules, skipped }
    : { success: false, error: parsed.error, skipped };
}
