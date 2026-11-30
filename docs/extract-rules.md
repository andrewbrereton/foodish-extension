# extract-rules.json

Coles and Woolworths change their pages without notice. So that a broken selector can be fixed without a store review, every selector and data path the extension reads lives in `data/extract-rules.json`, not in TypeScript. The extension ships a bundled copy; a newer copy on R2 (named in `manifest.json`) replaces it at runtime when it is valid.

The rules are **data only** (Chrome MV3 remote-code policy; AGENTS.md non-negotiable 3). A rule says *where* to look and names post-processors from a fixed list that ships in the extension. There are no conditionals, loops, expressions, arguments or user-defined transforms. Anything the format can't express needs a code change and a store release.

- Schema: `src/extract/rules-schema.ts` (zod). `pnpm validate:data` checks the bundled file in CI.
- Loader and evaluator: `src/extract/rules.ts`. Post-processors: `src/extract/post.ts`.

## Shape

```jsonc
{
  "formatVersion": 1,              // format this build understands; anything else is rejected
  "rulesVersion": "2026-12-01.1",  // 1–64 chars; sent with contributions and failure reports
  "retailers": {
    "coles": {
      "product": { "fields": { "<field>": [ /* alternatives */ ] }, "panelAnchor": [ /* optional */ ] },
      "list":    { "items": [ /* dom alternatives */ ], "fields": { "<field>": [ /* dom alternatives */ ] } },
      "cart":    { "items": [ /* dom alternatives */ ], "fields": { "<field>": [ /* dom alternatives */ ] } }
    },
    "woolworths": { /* same */ }
  }
}
```

Every object is strict: an unknown key, retailer, page type, field, source or post-processor fails validation.

**Fields:** `sku`, `gtin`, `name`, `brand`, `price`, `quantity`, `packSize`, `servingSize`, `ingredients`, `allergensContains`, `allergensMayContain`, `nutrition`, `hsr`, `categoryPath`. All are optional; leave a field out if the page doesn't show it.

**Alternatives** are tried in order. The first one that finds a value, survives its post-processors and has the right shape for the field wins. Each field takes 1–8 alternatives.

**List and cart pages:** `items` finds each product tile or cart line (the first selector that matches anything wins). The `fields` are then read *inside* each item, so they must be `dom` alternatives.

**Panel anchor (product pages, optional):** where the Foodish panel goes. Each entry is `{ "selector": "…", "position": "after" }`, with `position` one of `after` (default) or `before` (a sibling of the match), or `first` or `last` (inside the match), plus the usual `verified` and `note`. Up to 8 entries, tried in order; the first selector that matches wins. Nothing is read from the anchor. If none matches (or the key is absent), the panel shows as a collapsible tab fixed to the right edge of the window.

```json
"panelAnchor": [{ "selector": "[data-testid=\"product-details\"]", "position": "after" }]
```

## Alternatives

Common keys:

| Key | Default | Meaning |
| --- | --- | --- |
| `source` | (required) | `jsonld`, `script` or `dom` |
| `post` | `[]` | Up to 4 post-processor names, applied in order |
| `verified` | `false` | Whether someone has checked the rule against a live page. Informational; code ignores it |
| `note` | | Maintainer note, up to 300 chars. Code ignores it |

### `jsonld`

A path into the page's schema.org `Product`: the first `@type: "Product"` (or a `@type` array containing it) in any `<script type="application/ld+json">`, at the top level, in a top-level array or in `@graph`. Unparseable blocks are skipped.

```json
{ "source": "jsonld", "path": "offers.price", "post": ["number"] }
```

### `script`

A path into a JSON blob in a `<script>` element, picked by exactly one of:

- `scriptId`: `<script id="…">`, e.g. `__NEXT_DATA__`
- `scriptType`: `<script type="…">`, e.g. `application/json`. Every matching script is tried in document order until the path resolves.

```json
{ "source": "script", "scriptId": "__NEXT_DATA__", "path": "props.pageProps.product.ingredients", "post": ["stripHtml", "trim"] }
```

### `dom`

A CSS selector and what to read from the match:

| Key | Default | Meaning |
| --- | --- | --- |
| `selector` | (required) | CSS selector, up to 300 chars. An invalid selector makes the alternative fail, not the page |
| `read` | `"text"` | `"text"` (textContent), `"html"` (innerHTML, usually followed by `stripHtml`) or `{ "attr": "<name>" }`. `on*` attributes are refused |
| `all` | `false` | Read every match as an array, instead of the first |

```json
{ "source": "dom", "selector": "nav[aria-label=\"breadcrumb\"] li", "all": true, "post": ["trim"] }
```

### Not supported: page globals

Some sites keep product data in a JavaScript global (`window.__STATE__`). Content scripts run in an isolated world and can't see page globals; reading one needs a script in the page's main world (an MV3 `world: "MAIN"` content script) and a message bridge back to the content script. That is shipped code, so it would be allowed, but it adds a second content script and a message channel the page can also post to. It is deferred until a retailer is shown to need it; if one does, add a `global` source with a fixed allow-list of names in code.

## Paths

A path is dotted keys plus brackets. Nothing else:

| Syntax | Example | Meaning |
| --- | --- | --- |
| `key` | `name` | Object key (letters, digits, `_ $ @ -`) |
| `.key` | `brand.name` | Nested key |
| `[n]` | `offers[0].price` | Array index |
| `["key"]` | `["@graph"][1]`, `["a.b"]` | Key with other characters (no `"` or `\`) |
| `[*]` | `items[*].sku` | Every element of an array; the result is an array. **At most one per path** |

No filters, slices, negative indexes, recursive descent or expressions. Only own properties are read, so `constructor` or `length` never resolve.

## Post-processors

A closed list implemented in `src/extract/post.ts`. Each is a pure function with no arguments. If one returns nothing, the alternative fails and the next is tried.

| Name | Input → output |
| --- | --- |
| `trim` | Collapse whitespace and trim. Maps over arrays |
| `lowercase` | Lowercase. Maps over arrays |
| `number` | First number in the text: `"$4.50"` → 4.5, `"1,234 kJ"` → 1234. Maps over arrays |
| `stripHtml` | Remove tags and decode entities. Block ends (`</p>`, `<br>`, `</li>`, `</tr>`) become newlines and cell ends (`</td>`, `</th>`) become tabs. Maps over arrays |
| `splitLines` | Split on newlines, drop blank lines. Flattens arrays |
| `splitComma` | Split on commas outside `()` and `[]`, so `Emulsifier (322, 471)` stays whole. Flattens arrays |
| `parsePackSize` | `"500g"`, `"1.25L"`, `"6 x 375mL"` (→ 2250 mL), `"12 pack"` (→ 12 each), `"each"` → `{ value, unit }` with unit `g`, `kg`, `mL`, `L` or `each`. Maps over arrays |
| `parseNutritionTable` | A nutrition information panel → `{ basis, per100, perServe }` (see below) |

**`parseNutritionTable`** takes text lines (cells split by tabs, `|` or 2+ spaces), an array of rows (each an array of cells, or an object whose values are the cells in order), and reads the label in the first cell. A header row mentioning "per 100g/mL" and "per serve" sets the columns and the basis; without one, 3 columns are read as label, per serve, per 100 (the FSANZ layout) and 2 columns as label, per 100. Units are converted to kJ, g and mg (sodium). Energy given only in Cal/kcal is left `null`, not converted: unknown stays unknown.

## Field shapes

After post-processing, each field's value must have the right shape, or the alternative fails as `invalid`:

| Field | Shape |
| --- | --- |
| `sku` | Non-empty string (a number is converted to a string) |
| `gtin` | GTIN-8, -12, -13 or -14 with a valid check digit (`isValidGtin` in `src/contract`); a number is converted to a string |
| `name`, `brand`, `ingredients` | Non-empty string |
| `price`, `quantity` | Number ≥ 0 |
| `packSize`, `servingSize` | `Quantity` from `src/contract` |
| `allergensContains`, `allergensMayContain`, `categoryPath` | Non-empty array of strings (allergens also accept a single string) |
| `nutrition` | `Nutrition` from `src/contract` |
| `hsr` | 0.5–5 in half steps |

## API

```ts
import { applyItemRules, applyRules, loadRules } from '@/src/extract';

loadRules({ data: parsedRemoteJson, version: manifest.rules.version }); // or loadRules(null)
const { fields, failures } = applyRules(document, 'coles', 'product');
const { items, failures: listFailures } = applyItemRules(document, 'coles', 'list');
```

- `loadRules(remote)` picks the rules for later calls and returns `{ rules, source, version, rejected? }`. The sync layer fetches the R2 copy and verifies its SHA-256 against the manifest first; `loadRules` only takes the parsed object. It falls back to the bundled rules if the object fails validation or its `rulesVersion` differs from the manifest's. It never throws.
- `applyRules(doc, retailer, pageType)` returns the fields found and a `failures` list of `{ field, reason }`, where reason is `not-found` (no alternative found anything), `invalid` (something was found but rejected) or `no-rules`. A missing field is not always a problem (many products have no HSR); the caller decides what to report.
- `applyItemRules(doc, retailer, 'list' | 'cart')` returns one `{ element, fields, failures }` per tile or cart line, so the caller can attach a badge to `element`.

## Compatibility

The format is strict and versioned. A build accepts only its own `formatVersion` and the names it knows, so a remote file that uses a post-processor or field added in a later release is rejected as a whole by older builds, which keep using their bundled rules. Rules published to R2 must therefore use only the vocabulary of the oldest supported extension version. Adding vocabulary is a code change; bump `formatVersion` only for a breaking change.

## Status of the bundled rules

The bundled rules are **placeholders** (`"verified": false` on every alternative): real page samples haven't been collected yet. Replace them, and set `verified: true`, as each rule is checked against a live page. Tests use synthetic fixtures in `tests/fixtures/synthetic/`, not retailer pages.
