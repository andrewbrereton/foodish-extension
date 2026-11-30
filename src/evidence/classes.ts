// Functional class names: the one list shared by the evidence schema (an entry's
// `class`), additive lookups (normalise.ts strips a class prefix such as
// "colour (102)") and the ingredient parser (src/parse, which labels a token
// "Emulsifiers" as the emulsifier class).
//
// Keep this file free of path aliases and runtime dependencies: Node runs it
// directly (type stripping) in `pnpm validate:data`.

/**
 * Functional classes, in FSANZ wording and Australian spelling (Food Standards Code
 * Schedule 14, plus the class names labels commonly use: food acid, mineral salt,
 * vegetable gum).
 */
export const FUNCTIONAL_CLASSES = [
  'acidity regulator',
  'alkali',
  'anticaking agent',
  'antioxidant',
  'bleaching agent',
  'bulking agent',
  'colour',
  'colour fixative',
  'emulsifier',
  'emulsifying salt',
  'enzyme',
  'firming agent',
  'flavour enhancer',
  'flour treatment agent',
  'foaming agent',
  'food acid',
  'gelling agent',
  'glazing agent',
  'humectant',
  'intense sweetener',
  'mineral salt',
  'packaging gas',
  'preservative',
  'propellant',
  'raising agent',
  'sequestrant',
  'stabiliser',
  'sweetener',
  'thickener',
  'vegetable gum',
] as const;

export type FunctionalClass = (typeof FUNCTIONAL_CLASSES)[number];

/**
 * Other ways labels spell a class name, normalised (lower case, punctuation as
 * spaces): US spellings, "colouring", and "acid" for food acid. Plurals are handled
 * by the callers ("Emulsifiers" → emulsifier).
 */
export const CLASS_SPELLINGS: Readonly<Record<string, FunctionalClass>> = {
  'anti caking agent': 'anticaking agent',
  color: 'colour',
  colouring: 'colour',
  coloring: 'colour',
  stabilizer: 'stabiliser',
  'flavor enhancer': 'flavour enhancer',
  acid: 'food acid',
};
