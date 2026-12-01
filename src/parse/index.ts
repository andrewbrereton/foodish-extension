// Ingredient text → an ordered tree of tokens, with additives resolved to INS
// entries (src/evidence) and NOVA markers marked (data/nova-markers.yaml).
//
// Anything the parser can't make sense of (unbalanced brackets, placeholder text,
// markup, prose) gives `status: 'unparsed'` with no tokens at all: callers score
// that as unknown (grey), never as a clean result.

import { type AdditiveEntry, lookup } from '@/src/evidence';
import { CLASS_SPELLINGS, FUNCTIONAL_CLASSES, type FunctionalClass } from '@/src/evidence/classes';
import { normaliseCode, normaliseName } from '@/src/evidence/normalise';
import { isFortificant, isFortificantGroup, isPreamble } from './label-text';
import { matchMarkers } from './markers';
import {
  firstSentenceEnd,
  groups,
  headText,
  type RawItem,
  TokeniseError,
  tokenise,
} from './tokenise';

export type { FunctionalClass };

export interface AdditiveRef {
  /** Canonical INS number, e.g. "322(i)". */
  ins: string;
  /** The evidence entry, or null when additives.yaml has none for this number yet. */
  entry: AdditiveEntry | null;
  /** "colour (102)" → number, "Malic Acid" → name, "Malic Acid (296)" → both. */
  declaredAs: 'number' | 'name' | 'both';
}

export interface IngredientToken {
  /** As printed, without percentage or trailing punctuation. */
  text: string;
  percent?: number;
  children?: IngredientToken[];
  additive?: AdditiveRef;
  /** An accepted NOVA marker. Other matches are reported in `uncountedMarkers` only. */
  novaMarker?: { id: string; group: 2 | 3 | 4 };
  /** The FSANZ functional class when the token names one ("Emulsifiers" → emulsifier). */
  classLabel?: FunctionalClass;
  /**
   * A recognised vitamin or mineral added to fortify the food (data/fortificants.yaml),
   * or a "Vitamins (…)" / "Minerals (…)" heading whose items all are. Neutral for NOVA.
   * An additive that is also a vitamin ("Riboflavin" in a vitamins list) keeps `additive`.
   */
  fortificant?: true;
  /**
   * Named like an additive ("Calcium Carbonate", "Fumaric Acid") but no additives.yaml
   * entry matches: not yet assessed (#68). Listed in `unresolvedAdditiveLike`, and the
   * NOVA classifier never counts it as a group 1 food.
   */
  unresolvedAdditive?: true;
}

export interface UncountedMarker {
  id: string;
  group: 2 | 3 | 4;
  /** `proposed`: awaiting a decision. `not_adopted`: decided against (#31). */
  status: 'proposed' | 'not_adopted';
  /** The token text that matched. */
  text: string;
}

export interface ParsedIngredients {
  status: 'parsed';
  ingredients: IngredientToken[];
  /** "Contains: …" allergen statement items. */
  contains: string[];
  /** "May contain: …" (and "made on equipment that also processes …") items. */
  mayContain: string[];
  /**
   * Additive declarations with no evidence entry: class-prefixed names that don't
   * resolve ("Emulsifiers (Soy Lecithin)") and numbers missing from additives.yaml.
   * Feeds the "missing from additives.yaml" report. In label order, de-duplicated.
   */
  unresolvedAdditiveLike: string[];
  /**
   * Matches on markers with `status: proposed` or `not_adopted` (#31): for display
   * only, never a marker. The classifier does not count them as group 1 foods either.
   */
  uncountedMarkers: UncountedMarker[];
  /**
   * Sentences that are not ingredients: a leading preamble removed before parsing
   * (data/preambles.yaml, e.g. "Made in Australia from …"), then other sentences after
   * an allergen statement. In label order, without the full stop.
   */
  notes: string[];
}

export type UnparsedReason =
  | 'empty'
  | 'unbalanced_brackets'
  | 'truncated'
  | 'not_an_ingredient_list';

/** Unparseable input. Deliberately carries no tokens: score it as unknown (grey). */
export interface UnparsedIngredients {
  status: 'unparsed';
  reason: UnparsedReason;
}

export type IngredientsParse = ParsedIngredients | UnparsedIngredients;

// ── Additive-shaped text ─────────────────────────────────────────────────────

/** "Lecithin 322", "Caramel 150d", "Lecithin E322(i)": a name followed by its number. */
const NAME_THEN_CODE =
  /^(.*?\p{L}.*?)\s+((?:ins\s*|e\s*-?\s*)?\d{3,4}\S*(?:\s?\(\s*[ivx]+\s*\))?)$/iu;
/** "307b from soy": a source note after the additive. */
const SOURCE_NOTE = /^(.+?)\s+(?:derived\s+)?from\s+.+$/i;
const PERCENT = /^(?:min(?:imum)?\.?\s*)?(\d+(?:[.,]\d+)?)\s*%$/i;
const TRAILING_PERCENT = /\s*(?:min(?:imum)?\.?\s*)?(\d+(?:[.,]\d+)?)\s*%$/i;
/** A lookup key from normaliseCode ("322i", "160aii") split into number, letter and sub-number. */
const CODE_KEY = /^(\d{3,4})([a-h])?(i{1,3}|iv|vi{0,3}|ix|x)?$/;

/**
 * Canonical INS for a code-shaped string ("E322(i)" → "322(i)"), or null. Shape
 * detection is src/evidence's normaliseCode; this only restores the brackets.
 */
function parseCode(text: string): string | null {
  const key = normaliseCode(text.trim().replace(SOURCE_NOTE, '$1'));
  const m = key ? CODE_KEY.exec(key) : null;
  if (!m) return null;
  const [, digits, letter = '', roman = ''] = m;
  return `${digits}${letter}${roman ? `(${roman})` : ''}`;
}

function resolveCode(ins: string, declaredAs: AdditiveRef['declaredAs']): AdditiveRef {
  const entry = lookup(ins) ?? null;
  return { ins: entry?.ins ?? ins, entry, declaredAs };
}

function resolveName(text: string): AdditiveEntry | undefined {
  return lookup(text) ?? lookup(text.replace(SOURCE_NOTE, '$1'));
}

// ── Functional classes ───────────────────────────────────────────────────────

/** Every class name and label spelling (src/evidence/classes.ts), normalised. */
const CLASS_NAMES = new Map<string, FunctionalClass>([
  ...FUNCTIONAL_CLASSES.map((c) => [normaliseName(c), c] as const),
  ...Object.entries(CLASS_SPELLINGS),
]);
const CLASS_MODIFIER = /^(?:natural|artificial|added|permitted)\s+/;

/** The FSANZ class a head like "Emulsifiers", "Anti-caking Agent" or "Natural Colours" names. */
function classOf(text: string): FunctionalClass | undefined {
  const name = normaliseName(text).replace(CLASS_MODIFIER, '');
  const singular = name.endsWith('s') ? name.slice(0, -1) : name;
  return CLASS_NAMES.get(name) ?? CLASS_NAMES.get(singular);
}

/** "Colour 102", "Mineral Salt: 341" → [class, ins]. */
function inlineClassCode(text: string): [FunctionalClass, string] | undefined {
  const m = /^(.+?)[\s:]+(\S.*)$/.exec(text);
  if (!m?.[1] || !m[2]) return undefined;
  const cls = classOf(m[1]);
  const ins = cls && parseCode(m[2]);
  return cls && ins ? [cls, ins] : undefined;
}

/**
 * A bare chemical name that is not in additives.yaml yet: a mineral salt
 * ("Calcium Carbonate", "Ferrous Gluconate", "Trisodium Phosphate") or an "-ic acid"
 * ("Fumaric Acid"). Checked only after resolution, fortificants and NOVA markers, so
 * "Folic Acid" (a fortificant) and "Citric Acid" (an entry) never get here.
 */
const SALT_NAME =
  /^(?:mono|di|tri|tetra)?(?:sodium|potassium|calcium|magnesium|ammonium|ferrous|ferric|iron|zinc|copper|cupric|manganese|aluminium|aluminum)\s+(?:\p{L}+\s+)*\p{L}+(?:ate|ite|ide)s?$/u;
const ACID_NAME = /^\p{L}+ic acid$/u;

function isChemicalName(text: string): boolean {
  const name = normaliseName(text);
  return SALT_NAME.test(name) || ACID_NAME.test(name);
}

function isAdditiveLike(item: RawItem): boolean {
  const head = headText(item);
  return parseCode(head) !== null || classOf(head) !== undefined || !!inlineClassCode(head);
}

// ── Statements after the list ────────────────────────────────────────────────

const CONTAINS = /^contains?\b\s*:?\s*/i;
const MAY_CONTAIN =
  /^(?:may\s+(?:also\s+)?(?:contain|be\s+present)|(?:made|manufactured|produced|packed|processed)\s+(?:on|in)\s+(?:equipment|a\s+(?:facility|factory|premises|site))\s+(?:that|which)?\s*(?:also\s+)?(?:processes|handles|uses|packs|produces)|traces?\s+of)\b\s*:?\s*(?:traces?\s+of\s+)?/i;

// ── Garbage ──────────────────────────────────────────────────────────────────

const PLACEHOLDER =
  /^(?:see\b|refer\b|please\b|check\b|n\/?a$|nil$|none$|not\s+(?:available|applicable|provided)|ingredients?\s+(?:not|un)\s*available|information\s+(?:not|un)\s*available|image\b)/i;
/** "Wheat Fl…", "Salt... Read more": a cut-off list would score its missing tail as clean. */
const TRUNCATED = /(?:\.{3}|…)\s*$|\b(?:read|see|show|view)\s+more\s*$/i;
/** A single ingredient name longer than this is prose, not an ingredient. */
const MAX_HEAD_WORDS = 12;

class Unparsed extends Error {
  constructor(readonly reason: UnparsedReason) {
    super(reason);
  }
}

// ── Parser ───────────────────────────────────────────────────────────────────

/** Parse a label's ingredient text (ExtractedProduct.ingredientsRaw). */
export function parseIngredients(raw: string | null | undefined): IngredientsParse {
  const cleaned = clean(raw ?? '');
  if (!cleaned) return { status: 'unparsed', reason: 'empty' };
  const notes: string[] = [];
  const text = stripPreambles(cleaned, notes);
  if (!text) return { status: 'unparsed', reason: 'not_an_ingredient_list' };
  if (PLACEHOLDER.test(text) || /[<>]/.test(text) || !/\p{L}/u.test(text)) {
    return { status: 'unparsed', reason: 'not_an_ingredient_list' };
  }

  if (TRUNCATED.test(text)) return { status: 'unparsed', reason: 'truncated' };

  let items: RawItem[];
  try {
    items = tokenise(text);
  } catch (e) {
    if (e instanceof TokeniseError) return { status: 'unparsed', reason: 'unbalanced_brackets' };
    throw e;
  }

  const out: ParsedIngredients = {
    status: 'parsed',
    ingredients: [],
    contains: [],
    mayContain: [],
    unresolvedAdditiveLike: [],
    uncountedMarkers: [],
    notes,
  };
  const builder = new Builder(out);

  try {
    let mode: 'ingredients' | 'contains' | 'mayContain' | 'notes' = 'ingredients';
    let sentenceStart = true;
    for (const item of items) {
      const trailer = trailerOf(item.raw);
      if (trailer) {
        mode = trailer.mode;
        if (trailer.rest) out[mode].push(...splitAnd(trailer.rest));
      } else if (mode === 'ingredients') {
        for (const part of splitConjunction(item)) out.ingredients.push(builder.token(part, null));
      } else if (mode === 'notes' || sentenceStart) {
        // A new sentence after an allergen statement that isn't another statement.
        mode = 'notes';
        out.notes.push(item.raw);
      } else {
        out[mode].push(...splitAnd(item.raw));
      }
      sentenceStart = item.sentenceEnd;
    }
  } catch (e) {
    if (e instanceof Unparsed) return { status: 'unparsed', reason: e.reason };
    throw e;
  }

  if (out.ingredients.length === 0) return { status: 'unparsed', reason: 'not_an_ingredient_list' };
  return out;
}

function clean(raw: string): string {
  return withoutHeading(raw.normalize('NFKC').replace(/[​-‍﻿]/g, '').replace(/\s+/g, ' ').trim());
}

/** "Ingredients: Oats" → "Oats". */
function withoutHeading(text: string): string {
  return text
    .trim()
    .replace(/^ingredients?\s*[:\-–]\s*/i, '')
    .trim();
}

/**
 * Remove leading non-ingredient sentences ("Made in Australia from at least 90%
 * Australian ingredients.") into `notes`, one sentence at a time, from the start only.
 * An allergen statement is never a preamble. Returns what is left ('' if the whole
 * text was preamble).
 */
function stripPreambles(text: string, notes: string[]): string {
  let rest = text;
  while (rest) {
    const end = firstSentenceEnd(rest);
    const sentence = (end < 0 ? rest : rest.slice(0, end)).trim();
    if (!isPreamble(sentence) || trailerOf(sentence)) break;
    notes.push(sentence);
    rest = end < 0 ? '' : withoutHeading(rest.slice(end + 1));
  }
  return rest;
}

function trailerOf(raw: string): { mode: 'contains' | 'mayContain'; rest: string } | undefined {
  const may = MAY_CONTAIN.exec(raw);
  if (may) return { mode: 'mayContain', rest: raw.slice(may[0].length) };
  const contains = CONTAINS.exec(raw);
  if (contains) return { mode: 'contains', rest: raw.slice(contains[0].length) };
  return undefined;
}

function splitAnd(text: string): string[] {
  return text
    .split(/\s+(?:and|or)\s+|\s*&\s*/i)
    .map((s) => s.trim().replace(/[.,;:]+$/, ''))
    .filter(Boolean);
}

/**
 * Split "Salt and Raising Agents (500, 503)" or "471 & 472e" into separate items,
 * but only when one side is additive-shaped: "Herbs and Spices" and
 * "Mono- and Diglycerides" stay whole.
 */
function splitConjunction(item: RawItem): RawItem[] {
  const pieces: RawItem[] = [];
  let current: RawItem['parts'] = [];
  for (const part of item.parts) {
    if (typeof part !== 'string') {
      current.push(part);
      continue;
    }
    part.split(/\s+(?:and|&)\s+|\s+&|&\s+/i).forEach((seg, i) => {
      if (i > 0) {
        pieces.push(makeItem(current));
        current = [];
      }
      if (seg.trim()) current.push(seg);
    });
  }
  pieces.push(makeItem(current));
  if (pieces.length < 2 || pieces.some((p) => p.parts.length === 0)) return [item];
  return pieces.some(isAdditiveLike) ? pieces : [item];
}

function makeItem(parts: RawItem['parts']): RawItem {
  return { parts, raw: render(parts), sentenceEnd: false };
}

function render(parts: RawItem['parts']): string {
  return parts
    .map((p) => (typeof p === 'string' ? p : `(${p.items.map((i) => render(i.parts)).join(', ')})`))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * "Vitamins (Thiamin, Riboflavin, B12)": mark the items that are fortificants in a
 * vitamins or minerals list, and the heading too when every item is one.
 */
function markFortificantGroup(heading: IngredientToken, items: IngredientToken[]): void {
  for (const item of items) if (isFortificant(item.text, true)) item.fortificant = true;
  if (items.every((item) => item.fortificant)) heading.fortificant = true;
}

function parsePercent(text: string): number {
  return Number(text.replace(',', '.'));
}

const isCodeItem = (item: RawItem) =>
  groups(item).length === 0 && parseCode(headText(item)) !== null;

class Builder {
  private readonly unresolved = new Set<string>();
  private readonly uncounted = new Set<string>();

  constructor(private readonly out: ParsedIngredients) {}

  /**
   * Build a token from an item. `parent` is the class head the item sits under
   * ("Emulsifiers" for "Soy Lecithin"), so every child of a class is treated as an
   * additive declaration. `describes` marks children that only describe an
   * already-resolved additive ("322 (soy lecithin)"): they are not resolved again.
   */
  token(
    item: RawItem,
    parent: { text: string } | null,
    describes = false,
    inFortificantGroup = false,
  ): IngredientToken {
    let head = headText(item)
      .replace(/[.:]+$/, '')
      .trim();
    const token: IngredientToken = { text: head };

    const pct = TRAILING_PERCENT.exec(head);
    if (pct?.[1] && pct.index > 0) {
      token.percent = parsePercent(pct[1]);
      head = head.slice(0, pct.index).trim();
      token.text = head;
    }

    // Children: bracket items, minus any percentage-only ones.
    const childItems: RawItem[] = [];
    for (const g of groups(item)) {
      for (const child of g.items) {
        const p = PERCENT.exec(headText(child));
        if (p?.[1] && groups(child).length === 0) token.percent ??= parsePercent(p[1]);
        else childItems.push(...splitConjunction(child));
      }
    }

    if (!head || head.split(' ').length > MAX_HEAD_WORDS) {
      throw new Unparsed('not_an_ingredient_list');
    }

    if (!describes) this.resolve(token, head, childItems);

    const reportable =
      token.additive?.entry === null || (parent && !token.additive && !token.classLabel);
    // Keep a number declared beside a name: "Lactic Acid (270)", not "Lactic Acid".
    const ins =
      token.additive && token.additive.ins !== parseCode(token.text) ? token.additive.ins : '';
    const named = ins && !token.text.includes(ins) ? `${token.text} (${ins})` : token.text;
    if (reportable) this.report(parent ? `${parent.text} (${named})` : named);

    // An uncounted marker is reported without hiding an accepted one on the same token.
    for (const marker of matchMarkers(head, token.additive?.ins)) {
      if (marker.status === 'accepted') token.novaMarker ??= { id: marker.id, group: marker.group };
      else this.noteUncounted(marker.id, marker.group, marker.status, token.text);
    }

    if (isFortificant(head, false)) token.fortificant = true;
    // A bare chemical name with no entry (a class's children are reported above).
    if (
      !parent &&
      !describes &&
      !token.additive &&
      !token.classLabel &&
      !token.novaMarker &&
      !isFortificant(head, inFortificantGroup) &&
      isChemicalName(head)
    ) {
      token.unresolvedAdditive = true;
      this.report(token.text);
    }
    if (childItems.length > 0) {
      const under = token.classLabel ? { text: token.text } : null;
      const describing = describes || (!!token.additive && !token.classLabel);
      const fortificantGroup = isFortificantGroup(head);
      token.children = childItems.map((c) => this.token(c, under, describing, fortificantGroup));
      if (fortificantGroup) markFortificantGroup(token, token.children);
    }
    return token;
  }

  /** Set classLabel and additive. May consume a "(296)" child as the token's number. */
  private resolve(token: IngredientToken, head: string, childItems: RawItem[]) {
    const code = parseCode(head);
    if (code) {
      // "102", "E322", "307b from soy"; "322 (soy lecithin)" names it too.
      token.additive = resolveCode(code, childItems.length > 0 ? 'both' : 'number');
      return;
    }
    const cls = classOf(head);
    if (cls) {
      token.classLabel = cls;
      return;
    }
    const inline = inlineClassCode(head);
    if (inline) {
      // "Colour 102"
      token.classLabel = inline[0];
      token.additive = resolveCode(inline[1], 'number');
      return;
    }
    const named = NAME_THEN_CODE.exec(head);
    const namedCode = named?.[2] ? parseCode(named[2]) : null;
    if (namedCode) {
      // "Lecithin 322"
      token.additive = resolveCode(namedCode, 'both');
      return;
    }
    const only = childItems[0];
    if (childItems.length === 1 && only && isCodeItem(only)) {
      // "Malic Acid (296)": the number in brackets belongs to the name.
      childItems.length = 0;
      token.additive = resolveCode(parseCode(headText(only)) as string, 'both');
      return;
    }
    const entry = resolveName(head);
    if (entry) token.additive = { ins: entry.ins, entry, declaredAs: 'name' };
  }

  private report(text: string) {
    if (this.unresolved.has(text)) return;
    this.unresolved.add(text);
    this.out.unresolvedAdditiveLike.push(text);
  }

  private noteUncounted(
    id: string,
    group: 2 | 3 | 4,
    status: UncountedMarker['status'],
    text: string,
  ) {
    const key = `${id}\u0000${text.toLowerCase()}`;
    if (this.uncounted.has(key)) return;
    this.uncounted.add(key);
    this.out.uncountedMarkers.push({ id, group, status, text });
  }
}
