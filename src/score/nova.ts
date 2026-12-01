// NOVA classifier: parsed ingredients (src/parse) → NOVA group with reasons.
// Implements "How Foodish assigns a group" in docs/methodology.md, rule by rule.
//
// - NOVA groups come only from `novaMarker` on tokens (accepted markers in
//   data/nova-markers.yaml), never from `classLabel`.
// - Markers that are proposed or not adopted (`uncountedMarkers`, #31) never make a
//   product NOVA 4 or 2. A token that matched one is not counted as a group 1 food
//   either (see below), so it gives NOVA 3 at most.
// - Fortificants (`fortificant` on tokens: vitamins and minerals in
//   data/fortificants.yaml) are neutral: skipped, with whatever they contain.
// - Unparsed, missing or image-only ingredient lists are unknown (null). The only
//   exception: no ingredient text at all in a fresh category
//   (data/fresh-categories.yaml) is NOVA 1 by category.
// - An additive with no evidence entry, or a name that looks like one
//   (`unresolvedAdditive`, #68), is "not yet assessed": an `unassessed` reason, and
//   never a group 1 food, so the product is at least NOVA 3.

import freshData from '@/data/fresh-categories.yaml';
import type { ExtractedProduct } from '@/src/contract';
import { normaliseName } from '@/src/evidence/normalise';
import type { IngredientsParse, IngredientToken, UnparsedReason } from '@/src/parse';
import type { FreshCategoriesFile } from './fresh-categories-schema';

export type NovaGroup = 1 | 2 | 3 | 4;

export interface NovaReason {
  /**
   * marker:            a NOVA 4 marker (rule 3)
   * processed:         a preserving additive (group 3 hint), or another additive or
   *                    ingredient that is not a group 1 food (rule 4)
   * culinary:          a group 2 culinary ingredient (rules 4 and 5)
   * single_ingredient: one group 1 food (rule 2)
   * whole_foods:       only group 1 foods (rule 6)
   * category:          no ingredient list, fresh category (rule 2)
   * unassessed:        an additive, or a name that looks like one, with no evidence
   *                    entry yet ("not yet assessed"); counts as processed (rule 4)
   */
  kind:
    | 'marker'
    | 'processed'
    | 'culinary'
    | 'single_ingredient'
    | 'whole_foods'
    | 'category'
    | 'unassessed';
  /** The ingredient as printed, or the category name. */
  text: string;
  markerId?: string;
}

/** fortificants_only: the list names nothing but vitamins and minerals. */
export type NovaUnknownReason = 'image_only' | 'fortificants_only' | UnparsedReason;

export interface NovaResult {
  group: NovaGroup | null;
  reasons: NovaReason[];
  /** 'category': from the retailer category, not from an ingredient list. */
  confidence: 'derived' | 'category';
  /** Why the group is unknown, when `group` is null. */
  unknown?: NovaUnknownReason;
}

export type NovaProduct = Pick<ExtractedProduct, 'ingredientsIsImage' | 'categoryPath'>;

export function classifyNova(parsed: IngredientsParse, product: NovaProduct): NovaResult {
  // Rule 1: no usable ingredient list → unknown. An image is a list we can't read,
  // so it stays unknown even in a fresh category.
  if (product.ingredientsIsImage) {
    return { group: null, reasons: [], confidence: 'derived', unknown: 'image_only' };
  }
  if (parsed.status === 'unparsed') {
    // Rule 2, by category: only when there is no ingredient text at all.
    const fresh = parsed.reason === 'empty' ? freshCategory(product.categoryPath) : null;
    if (fresh) {
      return {
        group: 1,
        reasons: [{ kind: 'category', text: fresh }],
        confidence: 'category',
      };
    }
    return { group: null, reasons: [], confidence: 'derived', unknown: parsed.reason };
  }

  const uncounted = new Set(parsed.uncountedMarkers.map((m) => m.text.toLowerCase()));
  const found: Found = { markers: [], processed: [], culinary: [], whole: [] };
  for (const t of parsed.ingredients) visit(t, true, false, uncounted, found);

  const derived = (group: NovaGroup, reasons: NovaReason[]): NovaResult => ({
    group,
    reasons,
    confidence: 'derived',
  });

  // Rule 3: any NOVA 4 marker.
  if (found.markers.length > 0) return derived(4, found.markers);
  // Rule 5: group 2 only. An anticaking agent doesn't change that: NOVA Table 1
  // lists "table salt with added drying agents" as group 2 (see nova-markers.yaml).
  const onlyAnticaking = found.processed.every((r) => r.markerId === 'anticaking_agent');
  if (found.culinary.length > 0 && found.whole.length === 0 && onlyAnticaking) {
    return derived(2, found.culinary);
  }
  // Rule 4: group 1 foods with group 2 ingredients, or with additives. Conservative
  // reading: any additive or unclassified ingredient also rules out groups 1 and 2.
  if (found.processed.length > 0) return derived(3, [...found.processed, ...found.culinary]);
  if (found.culinary.length > 0) return derived(3, found.culinary);
  // Only fortificants: nothing to classify, so unknown rather than a guess.
  if (found.whole.length === 0) {
    return { group: null, reasons: [], confidence: 'derived', unknown: 'fortificants_only' };
  }
  // Rules 2 and 6: group 1 only.
  const counted = parsed.ingredients.filter((t) => !t.fortificant);
  const only = counted[0];
  if (counted.length === 1 && only && !hasCountedChildren(only)) {
    return derived(1, [{ kind: 'single_ingredient', text: only.text }]);
  }
  return derived(1, found.whole);
}

interface Found {
  markers: NovaReason[];
  processed: NovaReason[];
  culinary: NovaReason[];
  whole: NovaReason[];
}

/**
 * Sort one token (and its children) into the buckets. `food` says whether an
 * unmarked token here is a food in its own right: true at the top level and under
 * a plain compound ingredient ("Fruit (Dates, …)"); false under a marker, an
 * additive or a class name, where children only describe their parent
 * ("Emulsifiers (Soy Lecithin)", "Vegetable Oil (Canola)"). `covered` says the
 * parent already counts as processed (an additive, a class name or a group 3/4
 * marker), so an unmarked additive under it ("Preservative (220)") adds nothing new.
 */
function visit(
  t: IngredientToken,
  food: boolean,
  covered: boolean,
  uncounted: Set<string>,
  found: Found,
): void {
  if (t.fortificant) return; // neutral, with anything it contains
  const marker = t.novaMarker;
  if (marker?.group === 4) {
    add(found.markers, { kind: 'marker', text: t.text, markerId: marker.id });
  } else if (marker?.group === 3) {
    add(found.processed, { kind: 'processed', text: t.text, markerId: marker.id });
  } else if (marker?.group === 2) {
    add(found.culinary, { kind: 'culinary', text: t.text, markerId: marker.id });
  } else if (
    t.additive ||
    t.classLabel ||
    t.unresolvedAdditive ||
    uncounted.has(t.text.toLowerCase())
  ) {
    if (covered) {
      visitChildren(t, false, true, uncounted, found);
      return;
    }
    // An additive, a bare class name, or an uncounted marker: not a group 1
    // food. It never adds a NOVA 4 marker; it only rules out groups 1 and 2.
    const unassessed = t.unresolvedAdditive || t.additive?.entry === null;
    add(found.processed, { kind: unassessed ? 'unassessed' : 'processed', text: t.text });
  } else if (food && !hasCountedChildren(t)) {
    add(found.whole, { kind: 'whole_foods', text: t.text });
  }

  const plainCompound = food && !marker && !t.additive && !t.classLabel;
  const processed = !!t.additive || !!t.classLabel || (marker !== undefined && marker.group >= 3);
  visitChildren(t, plainCompound, covered || processed, uncounted, found);
}

/** True if the token has children other than fortificants ("Flour (Thiamin)" has none). */
function hasCountedChildren(t: IngredientToken): boolean {
  return t.children?.some((c) => !c.fortificant) ?? false;
}

function visitChildren(
  t: IngredientToken,
  food: boolean,
  covered: boolean,
  uncounted: Set<string>,
  found: Found,
): void {
  for (const c of t.children ?? []) visit(c, food, covered, uncounted, found);
}

/** One reason per marker id (or per text when there is none), in label order. */
function add(list: NovaReason[], reason: NovaReason): void {
  const dupe = list.some((r) =>
    reason.markerId ? r.markerId === reason.markerId : !r.markerId && r.text === reason.text,
  );
  if (!dupe) list.push(reason);
}

// ── Fresh categories ─────────────────────────────────────────────────────────

const fresh = freshData as FreshCategoriesFile;

/** Normalise a breadcrumb segment: case, punctuation and "&"/"and" ignored. */
function segmentKey(s: string): string {
  return normaliseName(s.replace(/&/g, ' and '))
    .split(' ')
    .filter((w) => w !== 'and')
    .join(' ');
}

const freshPaths = fresh.paths.map((p) => p.path.map(segmentKey));
const excludeTerms = fresh.exclude_terms.map(segmentKey);

/**
 * The fresh category a breadcrumb falls under (its last segment, for display),
 * or null. Exported for tests.
 */
export function freshCategory(categoryPath: readonly string[] | undefined): string | null {
  if (!categoryPath?.length) return null;
  const keys = categoryPath.map(segmentKey);
  if (keys.some((k) => excludeTerms.some((t) => ` ${k} `.includes(` ${t}`)))) return null;
  const matched = freshPaths.some((p) =>
    keys.some((_, i) => p.every((seg, j) => keys[i + j] === seg)),
  );
  return matched ? (categoryPath[categoryPath.length - 1] ?? null) : null;
}
