/**
 * Extract-rules loader and evaluator. See docs/extract-rules.md.
 *
 * Rules come from the bundled data/extract-rules.json, optionally replaced by the R2 copy
 * named in the manifest. The sync layer fetches that copy and verifies its checksum; this
 * module only validates it and falls back to the bundled rules if anything is wrong.
 */
import bundledJson from '@/data/extract-rules.json';
import {
  isValidGtin,
  type Nutrition,
  Nutrition as NutritionSchema,
  type Quantity,
  Quantity as QuantitySchema,
  type Retailer,
} from '@/src/contract';
import { type AllergenSplit, isAllergenSplit, isApproximate, NOT_STATED, POST } from './post';
import {
  type Alternative,
  type BadgeAnchor,
  compareVersions,
  type DomAlternative,
  type ExtractRules,
  type FieldName,
  type PageType,
  type PanelAnchor,
  type PathSegment,
  type PriceKind,
  parsePath,
  parseRules,
  type ReadProperty,
  type ScriptIdentity,
} from './rules-schema';

// ── Loading ──────────────────────────────────────────────────────────────────

export interface LoadedRules {
  rules: ExtractRules;
  source: 'bundled' | 'remote' | 'none';
  /** rulesVersion of the rules in use ('none' if even the bundled rules are invalid). */
  version: string;
  /** Why the remote rules were not used, if they were offered and rejected. */
  rejected?: string;
  /**
   * Remote entries skipped because they name a source, read kind, post-processor or position
   * this build doesn't know (present only when non-zero). See docs/extract-rules.md.
   */
  skipped?: number;
}

/** The R2 copy as handed over by the sync layer: parsed JSON, checksum already verified. */
export interface RemoteRules {
  data: unknown;
  /** manifest.rules.version; must equal the file's rulesVersion. */
  version: string;
}

/** This build's version (manifest.json), for the rules' `minExtVersion`; null if unknown. */
function runningExtVersion(): string | null {
  try {
    const rt = (
      globalThis as { chrome?: { runtime?: { getManifest?: () => { version?: string } } } }
    ).chrome?.runtime;
    return rt?.getManifest?.().version ?? null;
  } catch {
    return null;
  }
}

const EMPTY: ExtractRules = { formatVersion: 1, rulesVersion: 'none', retailers: {} };

function loadBundled(): LoadedRules {
  const parsed = parseRules(bundledJson, 'strict');
  // CI validates the bundled file, so this only fails on a broken build. Extract nothing
  // (every field shows as unknown) rather than throw in a content script.
  if (!parsed.success) return { rules: EMPTY, source: 'none', version: 'none' };
  return { rules: parsed.data, source: 'bundled', version: parsed.data.rulesVersion };
}

const bundled = loadBundled();
let active: LoadedRules = bundled;

/**
 * Choose the rules to use: the remote copy if it is valid, otherwise the bundled default.
 * Pass null (or nothing) to go back to the bundled rules. Never throws.
 */
export function loadRules(
  remote?: RemoteRules | null,
  extVersion: string | null = runningExtVersion(),
): LoadedRules {
  active = bundled;
  if (!remote) return active;
  // Compatible mode: a newer file's unknown keys are ignored and entries that use unknown
  // vocabulary are skipped, so additions don't cost older builds the whole file.
  const parsed = parseRules(remote.data, 'compatible');
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    active = {
      ...bundled,
      rejected: `invalid: ${first ? `${first.path.join('.')}: ${first.message}` : 'unknown'}`,
    };
  } else if (parsed.data.rulesVersion !== remote.version) {
    active = {
      ...bundled,
      rejected: `version mismatch: manifest ${remote.version}, file ${parsed.data.rulesVersion}`,
    };
  } else if (
    parsed.data.minExtVersion !== undefined &&
    (extVersion === null || compareVersions(extVersion, parsed.data.minExtVersion) < 0)
  ) {
    active = {
      ...bundled,
      rejected: `needs extension ${parsed.data.minExtVersion}, this is ${extVersion ?? 'unknown'}`,
    };
  } else {
    active = { rules: parsed.data, source: 'remote', version: parsed.data.rulesVersion };
    if (parsed.skipped > 0) active.skipped = parsed.skipped;
  }
  return active;
}

export function activeRules(): LoadedRules {
  return active;
}

// ── Paths ────────────────────────────────────────────────────────────────────

const MISSING = Symbol('missing');

function step(node: unknown, seg: Exclude<PathSegment, '*'>): unknown {
  if (typeof seg === 'object') {
    // [key=value]: exactly one element must match, so a duplicated entry (two
    // "Ingredients" blocks) is treated as missing rather than guessed.
    if (!Array.isArray(node)) return MISSING;
    const hits = node.filter(
      (el) =>
        el !== null &&
        typeof el === 'object' &&
        !Array.isArray(el) &&
        Object.hasOwn(el, seg.key) &&
        (el as Record<string, unknown>)[seg.key] === seg.value,
    );
    return hits.length === 1 ? hits[0] : MISSING;
  }
  if (typeof seg === 'number')
    return Array.isArray(node) && seg < node.length ? node[seg] : MISSING;
  if (node && typeof node === 'object' && !Array.isArray(node) && Object.hasOwn(node, seg)) {
    return (node as Record<string, unknown>)[seg];
  }
  return MISSING;
}

function walk(node: unknown, segments: PathSegment[]): unknown {
  let cur = node;
  for (const seg of segments) {
    if (seg === '*') return MISSING; // resolvePath handles the wildcard
    cur = step(cur, seg);
    if (cur === MISSING) return MISSING;
  }
  return cur;
}

/** Resolve a data path. With `[*]`, returns the array of values that resolved. */
export function resolvePath(root: unknown, path: string): unknown {
  const segments = parsePath(path);
  if (!segments) return undefined;
  const star = segments.indexOf('*');
  if (star < 0) {
    const v = walk(root, segments);
    return v === MISSING ? undefined : v;
  }
  const list = walk(root, segments.slice(0, star));
  if (!Array.isArray(list)) return undefined;
  const rest = segments.slice(star + 1);
  return list.map((item) => walk(item, rest)).filter((v) => v !== MISSING);
}

// ── Sources ──────────────────────────────────────────────────────────────────

function parseJson(text: string | null): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isProduct(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false;
  const type = (node as Record<string, unknown>)['@type'];
  return type === 'Product' || (Array.isArray(type) && type.includes('Product'));
}

/** The first schema.org Product in the page's ld+json blocks (top level, arrays or @graph). */
export function findJsonLdProduct(root: ParentNode): Record<string, unknown> | undefined {
  for (const script of root.querySelectorAll('script[type="application/ld+json"]')) {
    const data = parseJson(script.textContent);
    const candidates: unknown[] = Array.isArray(data) ? data : [data];
    for (const c of [...candidates]) {
      const graph = c && typeof c === 'object' ? (c as Record<string, unknown>)['@graph'] : null;
      if (Array.isArray(graph)) candidates.push(...graph);
    }
    const product = candidates.find(isProduct);
    if (product) return product as Record<string, unknown>;
  }
  return undefined;
}

/** Per-call state: parsed blobs, plus what the stale-script guard needs and found. */
interface Cache {
  jsonld?: Record<string, unknown> | null;
  scripts: Map<Element, unknown>;
  /** Product pages: the guard is on. List and cart items have no script alternatives. */
  guard?: {
    identity: ScriptIdentity[];
    skuAlts: Alternative[];
    /** The ld+json sku, once computed (null: none). */
    sku?: string | null;
    trusted: Map<Element, ScriptTrust>;
    /** Strongest problem seen: a script was skipped because it was stale or unverifiable. */
    problem?: 'stale' | 'unverified';
  };
}

type ScriptTrust = 'ok' | 'stale' | 'unverified';

function scriptSelector(a: { scriptId?: string; scriptType?: string }): string {
  return a.scriptId !== undefined ? `script[id="${a.scriptId}"]` : `script[type="${a.scriptType}"]`;
}

function parsedScript(el: Element, cache: Cache): unknown {
  if (!cache.scripts.has(el)) cache.scripts.set(el, parseJson(el.textContent));
  return cache.scripts.get(el);
}

/** The ld+json sku, read with the sku field's jsonld alternatives only. */
function jsonLdSku(root: ParentNode, cache: Cache): string | null {
  const guard = cache.guard;
  if (!guard) return null;
  if (guard.sku === undefined) {
    const alts = guard.skuAlts.filter((a) => a.source === 'jsonld');
    const r = alts.length > 0 ? applyField(root, 'sku', alts, cache) : null;
    guard.sku = r && 'value' in r ? (r.value as string).trim() : null;
  }
  return guard.sku;
}

/**
 * Stale-script guard. A script element may be read on a product page only if one of the
 * `scriptIdentity` entries for it resolves, in that element's JSON, to the ld+json sku.
 * Next.js keeps the first page's `__NEXT_DATA__` after a client-side navigation, so without
 * this the previous product's ingredients and nutrition would be attached to the new one.
 * Missing identity rules, a missing ld+json sku or a missing id all count as unverifiable,
 * and the script is not read.
 */
function scriptTrust(root: ParentNode, el: Element, cache: Cache): ScriptTrust {
  const guard = cache.guard;
  if (!guard) return 'ok';
  const known = guard.trusted.get(el);
  if (known) return known;
  let trust: ScriptTrust = 'unverified';
  const sku = jsonLdSku(root, cache);
  if (sku) {
    const data = parsedScript(el, cache);
    for (const id of guard.identity) {
      if (!el.matches(scriptSelector(id))) continue;
      const v = resolvePath(data, id.path);
      const s = isNumber(v) ? String(v) : typeof v === 'string' ? v.trim() : undefined;
      if (s === undefined || s === '') continue;
      if (s === sku) {
        trust = 'ok';
        break;
      }
      trust = 'stale';
    }
  }
  guard.trusted.set(el, trust);
  if (trust !== 'ok' && guard.problem !== 'stale') guard.problem = trust;
  return trust;
}

/**
 * One allow-listed DOM property (READ_PROPERTIES): a select's chosen `value`, its
 * `selectedIndex`, a checkbox's `checked`. Only own plain values come back (strings, finite
 * numbers, booleans as "true"/"false"); anything else, such as a property the element type
 * doesn't have, is undefined.
 */
function readProperty(el: Element, name: ReadProperty): string | number | undefined {
  if (!(name in el)) return undefined;
  const v: unknown = (el as unknown as Record<ReadProperty, unknown>)[name];
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'boolean') return String(v);
  return undefined;
}

function readDom(root: ParentNode, alt: DomAlternative): unknown {
  let elements: Element[];
  try {
    elements = alt.all
      ? [...root.querySelectorAll(alt.selector)]
      : [root.querySelector(alt.selector)].filter((e): e is Element => e !== null);
  } catch {
    return undefined; // invalid selector
  }
  const values = elements.map((el) => {
    if (alt.read === 'text') return el.textContent ?? '';
    if (alt.read === 'html') return el.innerHTML;
    if ('kind' in alt.read) return readProperty(el, alt.read.name);
    return el.getAttribute(alt.read.attr) ?? undefined;
  });
  const present = values.filter((v) => v !== undefined);
  return alt.all ? present : present[0];
}

function readAlternative(root: ParentNode, alt: Alternative, cache: Cache): unknown {
  switch (alt.source) {
    case 'jsonld': {
      if (cache.jsonld === undefined) cache.jsonld = findJsonLdProduct(root) ?? null;
      return cache.jsonld ? resolvePath(cache.jsonld, alt.path) : undefined;
    }
    case 'script': {
      for (const el of root.querySelectorAll(scriptSelector(alt))) {
        if (scriptTrust(root, el, cache) !== 'ok') continue;
        const v = resolvePath(parsedScript(el, cache), alt.path);
        if (!isEmpty(v)) return v;
      }
      return undefined;
    }
    case 'dom':
      return readDom(root, alt);
  }
}

// ── Field kinds ──────────────────────────────────────────────────────────────

export interface FieldValues {
  sku?: string;
  gtin?: string;
  name?: string;
  brand?: string;
  price?: number;
  quantity?: number;
  packSize?: Quantity;
  servingSize?: Quantity;
  ingredients?: string;
  allergensContains?: string[];
  allergensMayContain?: string[];
  nutrition?: Nutrition;
  hsr?: number;
  categoryPath?: string[];
}

const isString = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStringList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length > 0 && v.every(isString);

/** A GTIN published as text: used as published (trimmed), if the check digit passes. */
function gtinFromText(v: string): string | undefined {
  const s = v.trim();
  return isValidGtin(s) ? s : undefined;
}

/**
 * A GTIN published as a JSON number. A string is always used as published (the raw
 * text); a number has lost its leading zeros, because JSON numbers can't carry them
 * (RFC 8259), so the published digits are gone. Every GTIN fits in a double exactly
 * (14 digits < 2^53), so String(v) is the number's raw text. Left-pad to 13 digits, then
 * 14, and keep the first that passes the check digit; otherwise drop it (unknown, not
 * guessed). Fewer than 8 digits is never a GTIN (the shortest is GTIN-8), so it is
 * dropped before padding: otherwise 17 would pad to "0000000000017", which passes the
 * check digit. Exported for tests.
 */
export function gtinFromNumber(v: unknown): string | undefined {
  if (!isNumber(v) || !Number.isSafeInteger(v) || v <= 0) return undefined;
  const digits = String(v);
  if (digits.length < 8) return undefined;
  for (const length of [13, 14]) {
    if (digits.length > length) continue;
    const padded = digits.padStart(length, '0');
    if (isValidGtin(padded)) return padded;
  }
  return undefined;
}

/** Shape check per field, so a rule that resolves to the wrong kind of value fails. */
const CHECK: Record<FieldName, (v: unknown) => unknown> = {
  sku: (v) => (isNumber(v) ? String(v) : isString(v) ? v : undefined),
  // A GTIN with a bad check digit is dropped, so the next alternative gets a chance.
  gtin: (v) => (isString(v) ? gtinFromText(v) : gtinFromNumber(v)),
  name: (v) => (isString(v) ? v : undefined),
  brand: (v) => (isString(v) ? v : undefined),
  price: (v) => (isNumber(v) && v >= 0 ? v : undefined),
  quantity: (v) => (isNumber(v) && v >= 0 ? v : undefined),
  packSize: (v) => (QuantitySchema.safeParse(v).success ? v : undefined),
  servingSize: (v) => (QuantitySchema.safeParse(v).success ? v : undefined),
  ingredients: (v) => (isString(v) ? v : undefined),
  allergensContains: (v) => (isStringList(v) ? v : isString(v) ? [v] : undefined),
  allergensMayContain: (v) => (isStringList(v) ? v : isString(v) ? [v] : undefined),
  nutrition: (v) => (NutritionSchema.safeParse(v).success ? v : undefined),
  hsr: (v) => (isNumber(v) && v >= 0.5 && v <= 5 && Number.isInteger(v * 2) ? v : undefined),
  categoryPath: (v) => (isStringList(v) ? v : undefined),
};

function isEmpty(v: unknown): boolean {
  return (
    v === undefined ||
    v === null ||
    (typeof v === 'string' && v.trim() === '') ||
    (Array.isArray(v) && v.length === 0)
  );
}

// ── Applying ─────────────────────────────────────────────────────────────────

export type FailureReason =
  /** No rules for this retailer, page type or field. */
  | 'no-rules'
  /** No alternative found anything on the page. */
  | 'not-found'
  /** Something was found, but post-processing or the shape check rejected it. */
  | 'invalid'
  /**
   * field 'page' only: an embedded script describes a different product than the ld+json
   * (stale after a client-side navigation), so it was not read.
   */
  | 'stale'
  /** field 'page' only: a script could not be matched to the ld+json sku, so it was not read. */
  | 'unverified';

export interface FieldFailure {
  /** 'page': no rules for this retailer and page type. 'items': no tile or cart line found. */
  field: FieldName | 'items' | 'page';
  reason: FailureReason;
}

export interface ApplyResult {
  fields: FieldValues;
  failures: FieldFailure[];
  /**
   * Fields whose value the page gives as approximate ("approx. 170g"). The value is still
   * in `fields`; this only marks it. Absent when nothing is approximate.
   */
  approximate?: FieldName[];
}

type FieldResult = { value: unknown; approximate: boolean } | { reason: FailureReason };

/**
 * A splitAllergenStatement result feeds both allergen fields: each takes its own half. An
 * empty half means the statement names none of that kind, which is not-found, not invalid.
 */
function allergenPart(
  field: 'allergensContains' | 'allergensMayContain',
  v: AllergenSplit,
): string[] | null {
  const part = field === 'allergensContains' ? v.contains : v.mayContain;
  return part.length > 0 ? part : null;
}

function applyField(
  root: ParentNode,
  field: FieldName,
  alts: Alternative[],
  cache: Cache,
): FieldResult {
  let reason: FailureReason = 'not-found';
  for (const alt of alts) {
    let v = readAlternative(root, alt, cache);
    if (isEmpty(v)) continue;
    for (const name of alt.post) {
      v = POST[name](v);
      if (isEmpty(v) || v === NOT_STATED) break;
    }
    if (v === NOT_STATED) continue; // the page states none: not found, not invalid
    if (isAllergenSplit(v)) {
      if (field !== 'allergensContains' && field !== 'allergensMayContain') {
        reason = 'invalid';
        continue;
      }
      const part = allergenPart(field, v);
      if (part === null) continue; // a statement, but none of this kind
      v = part;
    }
    let approximate = false;
    if (isApproximate(v)) {
      approximate = true;
      v = { value: v.value, unit: v.unit };
    }
    const checked = isEmpty(v) ? undefined : CHECK[field](v);
    if (checked !== undefined) return { value: checked, approximate };
    reason = 'invalid';
  }
  return { reason };
}

function applyFields(
  root: ParentNode,
  fieldRules: Partial<Record<FieldName, Alternative[]>>,
  identity?: ScriptIdentity[],
): ApplyResult {
  const cache: Cache = { scripts: new Map() };
  if (identity !== undefined) {
    cache.guard = { identity, skuAlts: fieldRules.sku ?? [], trusted: new Map() };
  }
  const fields: Record<string, unknown> = {};
  const failures: FieldFailure[] = [];
  const approximate: FieldName[] = [];
  for (const [field, alts] of Object.entries(fieldRules) as [FieldName, Alternative[]][]) {
    const r = applyField(root, field, alts, cache);
    if ('value' in r) {
      fields[field] = r.value;
      if (r.approximate) approximate.push(field);
    } else failures.push({ field, reason: r.reason });
  }
  if (cache.guard?.problem) failures.unshift({ field: 'page', reason: cache.guard.problem });
  const result: ApplyResult = { fields: fields as FieldValues, failures };
  if (approximate.length > 0) result.approximate = approximate;
  return result;
}

/**
 * Extract the page-level fields for a retailer and page type. On a product page that is
 * every field; on list and cart pages there are none (use applyItemRules). Fields with no
 * value are reported in `failures`; whether a missing field matters is up to the caller
 * (a product may truly have no HSR or brand).
 */
export function applyRules(
  doc: ParentNode,
  retailer: Retailer,
  pageType: PageType,
  rules: ExtractRules = active.rules,
): ApplyResult {
  const page = rules.retailers[retailer]?.[pageType];
  if (!page) return { fields: {}, failures: [{ field: 'page', reason: 'no-rules' }] };
  if (pageType !== 'product') return { fields: {}, failures: [] };
  // Product pages always run the stale-script guard; with no scriptIdentity rules, no
  // script alternative can be verified, so none is read.
  const identity = 'scriptIdentity' in page ? (page.scriptIdentity ?? []) : [];
  return applyFields(doc, page.fields, identity);
}

/** Where the product panel goes, from the first `panelAnchor` rule that matches. */
export interface PanelPlacement {
  element: Element;
  position: PanelAnchor['position'];
}

/**
 * The first panelAnchor selector that matches on this product page, or null (the caller
 * then falls back to a fixed tab). An invalid selector is skipped.
 */
export function findPanelAnchor(
  doc: ParentNode,
  retailer: Retailer,
  rules: ExtractRules = active.rules,
): PanelPlacement | null {
  for (const anchor of rules.retailers[retailer]?.product?.panelAnchor ?? []) {
    let element: Element | null = null;
    try {
      element = doc.querySelector(anchor.selector);
    } catch {
      continue;
    }
    if (element) return { element, position: anchor.position };
  }
  return null;
}

/** Where a tile badge goes, from the first `badgeAnchor` rule that matches inside the tile. */
export interface BadgePlacement {
  element: Element;
  position: BadgeAnchor['position'];
}

export interface ItemResult extends ApplyResult {
  element: Element;
}

/**
 * List and cart pages: find each product tile or cart line with the `items` selectors (the
 * first alternative that matches anything wins) and extract the item fields inside it.
 */
export function applyItemRules(
  doc: ParentNode,
  retailer: Retailer,
  pageType: Exclude<PageType, 'product'>,
  rules: ExtractRules = active.rules,
): { items: ItemResult[]; failures: FieldFailure[] } {
  const page = rules.retailers[retailer]?.[pageType];
  if (!page) return { items: [], failures: [{ field: 'page', reason: 'no-rules' }] };
  for (const alt of page.items) {
    let elements: Element[];
    try {
      elements = [...doc.querySelectorAll(alt.selector)];
    } catch {
      continue;
    }
    if (elements.length === 0) continue;
    return {
      items: elements.map((element) => ({ element, ...applyFields(element, page.fields) })),
      failures: [],
    };
  }
  return { items: [], failures: [{ field: 'items', reason: 'not-found' }] };
}

/**
 * The `items` selectors for a list or cart page, in rule order. Incremental callers (tile
 * badges) use them to match newly added nodes without re-running applyItemRules on the page.
 */
export function itemSelectors(
  retailer: Retailer,
  pageType: Exclude<PageType, 'product'>,
  rules: ExtractRules = active.rules,
): string[] {
  return (rules.retailers[retailer]?.[pageType]?.items ?? []).map((a) => a.selector);
}

/**
 * Read only the named item fields inside one tile or cart line (the same alternatives and
 * checks as applyItemRules). A field with no rules is reported as `no-rules`.
 */
export function readItemFields(
  element: Element,
  retailer: Retailer,
  pageType: Exclude<PageType, 'product'>,
  names: readonly FieldName[],
  rules: ExtractRules = active.rules,
): ApplyResult {
  const all = rules.retailers[retailer]?.[pageType]?.fields ?? {};
  const picked: Partial<Record<FieldName, Alternative[]>> = {};
  const missing: FieldFailure[] = [];
  for (const name of names) {
    const alts = all[name];
    if (alts) picked[name] = alts;
    else missing.push({ field: name, reason: 'no-rules' });
  }
  const result = applyFields(element, picked);
  result.failures.push(...missing);
  return result;
}

/**
 * Where a list tile's badge goes: the first `badgeAnchor` selector that matches inside the
 * tile, or null (the caller then uses the tile's top-right corner). An invalid selector is
 * skipped.
 */
export function findBadgeAnchor(
  tile: Element,
  retailer: Retailer,
  rules: ExtractRules = active.rules,
): BadgePlacement | null {
  for (const anchor of rules.retailers[retailer]?.list?.badgeAnchor ?? []) {
    let element: Element | null = null;
    try {
      element = tile.querySelector(anchor.selector);
    } catch {
      continue;
    }
    if (element) return { element, position: anchor.position };
  }
  return null;
}

/**
 * The `resultsContainer` selectors for a retailer's list pages, in rule order (empty if none).
 * The tile badges scope their observer to the first match that contains a tile.
 */
export function resultsContainerSelectors(
  retailer: Retailer,
  rules: ExtractRules = active.rules,
): string[] {
  return (rules.retailers[retailer]?.list?.resultsContainer ?? []).map((c) => c.selector);
}

/**
 * The `cartRoot` selectors for a retailer, in rule order (empty if none): the element that
 * holds the cart lines (the Coles trolley drawer, mounted only while open).
 */
export function cartRootSelectors(
  retailer: Retailer,
  rules: ExtractRules = active.rules,
): string[] {
  return (rules.retailers[retailer]?.cart?.cartRoot ?? []).map((c) => c.selector);
}

/**
 * Where the cart summary docks: the first `cartSummaryAnchor` selector that matches, looked up
 * inside `root` (the cart root) first and then on the whole page, or null (a floating card).
 * An invalid selector is skipped.
 */
export function findCartSummaryAnchor(
  doc: ParentNode,
  retailer: Retailer,
  root: ParentNode | null = null,
  rules: ExtractRules = active.rules,
): PanelPlacement | null {
  for (const anchor of rules.retailers[retailer]?.cart?.cartSummaryAnchor ?? []) {
    for (const scope of root ? [root, doc] : [doc]) {
      let element: Element | null = null;
      try {
        element = scope.querySelector(anchor.selector);
      } catch {
        break;
      }
      if (element) return { element, position: anchor.position };
    }
  }
  return null;
}

/** Whether the retailer's cart line price is the unit price or the line total; null: unconfirmed. */
export function cartPriceIs(
  retailer: Retailer,
  rules: ExtractRules = active.rules,
): PriceKind | null {
  return rules.retailers[retailer]?.cart?.priceIs ?? null;
}
