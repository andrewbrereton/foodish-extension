// Normalisation for additive lookups. Shared by the build-time index (index.ts),
// the data validator (scripts/validate-data.ts) and, later, the ingredient parser.
// Keep this file free of path aliases and runtime dependencies: Node runs it
// directly (type stripping) in `pnpm validate:data`.

/**
 * Words that labels put in front of an additive, as in "colour (102)",
 * "Emulsifiers (Soy Lecithin)" or "Acidity Regulator (Malic Acid)". Matched after
 * normalisation (lower case, punctuation to spaces) and after a trailing plural "s"
 * is dropped. Includes US spellings and common label-only terms such as "food acid".
 */
const LABEL_PREFIXES = new Set([
  'acid',
  'acidity regulator',
  'alkali',
  'anticaking agent',
  'anti caking agent',
  'antioxidant',
  'bleaching agent',
  'bulking agent',
  'color',
  'colour',
  'colouring',
  'coloring',
  'colour fixative',
  'emulsifier',
  'emulsifying salt',
  'enzyme',
  'firming agent',
  'flavor enhancer',
  'flavour enhancer',
  'flour treatment agent',
  'foaming agent',
  'food acid',
  'gelling agent',
  'glazing agent',
  'humectant',
  'intense sweetener',
  'mineral salt',
  'preservative',
  'propellant',
  'raising agent',
  'sequestrant',
  'stabilizer',
  'stabiliser',
  'sweetener',
  'thickener',
  'vegetable gum',
]);

const CODE = /^(?:ins|e)?\s*-?\s*(\d{3,4})\s*([a-z])?\s*(?:\(\s*([ivx]+)\s*\)|\s?([ivx]+))?$/;

function isLabelPrefix(words: string): boolean {
  const w = words.trim();
  return LABEL_PREFIXES.has(w) || (w.endsWith('s') && LABEL_PREFIXES.has(w.slice(0, -1)));
}

/** Lower case, Unicode-normalised, whitespace collapsed. */
function basic(input: string): string {
  return input.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Normalise an INS number or E-number to its lookup key: "E471" → "471",
 * "INS 322(i)" → "322i", "322 (i)" → "322i", "e-150d" → "150d". Returns null
 * when the input isn't number-shaped.
 */
export function normaliseCode(input: string): string | null {
  const s = basic(input).replace(/[.‐-―]/g, '-');
  const m = CODE.exec(s);
  if (!m) return null;
  const [, digits, letter = '', roman = m[4] ?? ''] = m;
  return `${digits}${letter}${roman}`;
}

/** Normalise a name or alias: lower case, punctuation and runs of spaces to one space. */
export function normaliseName(input: string): string {
  return basic(input)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Normalise anything a label might say about an additive (a number, an E-number,
 * a name, or a class-prefixed form like "colour (102)") to one lookup key.
 * Numbers become "#<code>" and names "n:<name>" so the two can never collide.
 */
export function lookupKey(input: string): string {
  let s = basic(input);

  // "colour (102)", "Emulsifiers (Soy Lecithin)", "thickener 1422", "colour: 102"
  const bracketed = /^([^()]+?)\s*[(:[]\s*(.+?)\s*[)\]]?$/.exec(s);
  if (bracketed?.[1] && bracketed[2] && isLabelPrefix(normaliseName(bracketed[1]))) {
    s = bracketed[2];
  } else {
    const spaced = /^(.+?)\s+((?:ins|e)?\s*-?\s*\d{3,4}.*)$/.exec(s);
    if (spaced?.[1] && spaced[2] && isLabelPrefix(normaliseName(spaced[1]))) s = spaced[2];
  }

  const code = normaliseCode(s);
  return code ? `#${code}` : `n:${normaliseName(s)}`;
}

/** Every lookup key an entry answers to: its INS number (and so E-number), names and aliases. */
export function entryKeys(entry: {
  ins: string;
  names: readonly string[];
  aliases: readonly string[];
}): Set<string> {
  return new Set([entry.ins, ...entry.names, ...entry.aliases].map(lookupKey));
}
