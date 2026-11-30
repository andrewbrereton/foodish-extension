// Stage 1 of the ingredient parser: split raw label text into a tree of items.
// Commas and semicolons separate items at every depth; a full stop separates
// items at the top level only (and marks a sentence end). Brackets of any kind
// open a nested list. Nothing is resolved here: that is index.ts's job.

/** A bracketed list inside an item, e.g. the "(Dates, Raspberry Pieces)" of "Fruit (…)". */
export interface RawGroup {
  items: RawItem[];
}

/** One item between separators: text runs interleaved with bracket groups. */
export interface RawItem {
  parts: (string | RawGroup)[];
  /** The item as printed (trimmed). */
  raw: string;
  /** True when a top-level full stop follows this item. */
  sentenceEnd: boolean;
}

export class TokeniseError extends Error {}

const OPEN: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
const CLOSE = new Set([')', ']', '}']);
/** "(i)", "( ii )": an INS sub-number, kept as text when it follows a number ("322(i)"). */
const ROMAN_SUFFIX = /^\(\s*(?:i{1,3}|iv|vi{0,3}|ix|x)\s*\)/i;
const ENDS_WITH_CODE = /\d[a-z]?\s?$/i;

/**
 * Tokenise ingredient text. Throws TokeniseError on unbalanced or mismatched brackets.
 */
export function tokenise(text: string): RawItem[] {
  let i = 0;

  function list(close: string | null): RawItem[] {
    const items: RawItem[] = [];
    let parts: (string | RawGroup)[] = [];
    let buf = '';
    let start = i;

    const finish = (sentenceEnd: boolean) => {
      if (buf) parts.push(buf);
      const raw = text.slice(start, i).trim();
      if (raw || parts.some((p) => typeof p !== 'string')) items.push({ parts, raw, sentenceEnd });
      else if (sentenceEnd && items.length > 0) {
        const last = items[items.length - 1];
        if (last) last.sentenceEnd = true;
      }
      parts = [];
      buf = '';
    };

    while (i < text.length) {
      const c = text[i] as string;
      if (c in OPEN) {
        const rest = text.slice(i);
        const roman = ROMAN_SUFFIX.exec(rest);
        if (roman && ENDS_WITH_CODE.test(buf)) {
          buf += roman[0];
          i += roman[0].length;
          continue;
        }
        if (buf) parts.push(buf);
        buf = '';
        i++;
        parts.push({ items: list(OPEN[c] as string) });
        continue;
      }
      if (CLOSE.has(c)) {
        if (c !== close) throw new TokeniseError(`unexpected "${c}"`);
        finish(false);
        i++;
        return items;
      }
      if (c === ',' && /\d/.test(text[i - 1] ?? '') && /^,\d{1,2}\s*%/.test(text.slice(i))) {
        buf += c; // a decimal comma: "61,5%"
        i++;
        continue;
      }
      if (c === ',' || c === ';') {
        finish(false);
        i++;
        start = i;
        continue;
      }
      if (c === '.' && close === null && isSentenceStop(text, i)) {
        finish(true);
        i++;
        start = i;
        continue;
      }
      buf += c;
      i++;
    }
    if (close !== null) throw new TokeniseError(`missing "${close}"`);
    finish(false);
    return items;
  }

  return list(null);
}

/**
 * Index of the full stop that ends the first top-level sentence of `text`, or -1 if
 * there is none. Full stops inside brackets or numbers don't count; brackets are
 * only counted, not checked (tokenise does that).
 */
export function firstSentenceEnd(text: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (c in OPEN) depth++;
    else if (CLOSE.has(c)) depth = Math.max(0, depth - 1);
    else if (c === '.' && depth === 0 && isSentenceStop(text, i)) return i;
  }
  return -1;
}

/** A full stop ends a sentence unless it sits inside a number ("2.5%"). */
function isSentenceStop(text: string, i: number): boolean {
  const prev = text[i - 1] ?? '';
  const next = text[i + 1] ?? '';
  return !(/\d/.test(prev) && /\d/.test(next));
}

/** Render an item's head text: its text runs joined, without bracket groups. */
export function headText(item: RawItem): string {
  return item.parts
    .filter((p): p is string => typeof p === 'string')
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The item's bracket groups, in order. */
export function groups(item: RawItem): RawGroup[] {
  return item.parts.filter((p): p is RawGroup => typeof p !== 'string');
}
