# extract-rules.json

Coles and Woolworths change their pages without notice. So that a broken selector can be fixed without a store review, every selector and data path the extension reads lives in `data/extract-rules.json`, not in TypeScript. The extension ships a bundled copy; a newer copy on R2 (named in `manifest.json`) replaces it at runtime when it is valid.

The rules are **data only** (Chrome MV3 remote-code policy; AGENTS.md non-negotiable 3). A rule says *where* to look and names post-processors from a fixed list that ships in the extension. There are no conditionals, loops, expressions, arguments or user-defined transforms. Anything the format can't express needs a code change and a store release.

- Schema: `src/extract/rules-schema.ts` (zod). `pnpm validate:data` checks the bundled file in CI.
- Loader and evaluator: `src/extract/rules.ts`. Post-processors: `src/extract/post.ts`.

## Shape

```jsonc
{
  "formatVersion": 1,              // format this build understands; anything else is rejected
  "rulesVersion": "2026-12-01.1",  // YYYY-MM-DD.N; sent with contributions and failure reports
  "minExtVersion": "1.4.0",        // optional; older builds keep their bundled rules (see Compatibility)
  "retailers": {
    "coles": {
      "product": {
        "fields": { "<field>": [ /* alternatives */ ] },
        "panelAnchor": [ /* optional */ ],
        "scriptIdentity": [ /* where each embedded script names its product (stale guard) */ ]
      },
      "list":    { "items": [ /* dom alternatives */ ], "fields": { "<field>": [ /* dom alternatives */ ] }, "badgeAnchor": [ /* optional */ ], "resultsContainer": [ /* optional */ ] },
      "cart":    { "items": [ /* dom alternatives */ ], "fields": { "<field>": [ /* dom alternatives */ ] }, "cartRoot": [ /* optional */ ], "cartSummaryAnchor": [ /* optional */ ], "priceIs": "unit" | "line" /* optional */ }
    },
    "woolworths": { /* same */ }
  }
}
```

In the bundled file every object is strict: an unknown key, retailer, page type, field, source or post-processor fails `pnpm validate:data`. The remote copy is read more leniently, so that additions in a later release don't cost older builds the whole file (see [Compatibility](#compatibility)).

**Fields:** `sku`, `gtin`, `name`, `brand`, `price`, `quantity`, `packSize`, `servingSize`, `ingredients`, `allergensContains`, `allergensMayContain`, `nutrition`, `hsr`, `categoryPath`. All are optional; leave a field out if the page doesn't show it.

**Alternatives** are tried in order. The first one that finds a value, survives its post-processors and has the right shape for the field wins. Each field takes 1–8 alternatives.

**Stale script guard (product pages):** see [below](#stale-script-guard).

**List and cart pages:** `items` finds each product tile or cart line (the first selector that matches anything wins). The `fields` are then read *inside* each item, so they must be `dom` alternatives.

**Panel anchor (product pages, optional):** where the Foodish panel goes. Each entry is `{ "selector": "…", "position": "after" }`, with `position` one of `after` (default) or `before` (a sibling of the match), or `first` or `last` (inside the match), plus the usual `verified` and `note`. Up to 8 entries, tried in order; the first selector that matches wins. Nothing is read from the anchor. If none matches (or the key is absent), the panel shows as a collapsible tab fixed to the right edge of the window.

```json
"panelAnchor": [{ "selector": "[data-testid=\"product-details\"]", "position": "after" }]
```

**Badge anchor (list pages, optional):** where each tile's Foodish badge goes. Same entry shape as `panelAnchor`, but the selector is matched *inside each tile*, and `position` also takes `top-right` or `bottom-right`: the badge is pinned to that corner of the match, out of the tile's flex or grid layout. The match should be a positioned box (`position: relative` or similar, such as the tile's image wrapper); if it is not, the badge falls back to an in-flow top-right row. Tried in order; if none matches (or the key is absent), the badge sits at the tile's own top-right corner, the same way. Added in #20 (corner positions in #65); see [Compatibility](#compatibility) for how older builds treat it.

```json
"badgeAnchor": [{ "selector": "[class*=\"ProductTileImageWrapper\"]", "position": "top-right" }]
```

**Results container (list pages, optional):** `resultsContainer` is a list of `{ "selector": "…" }` entries (plus `verified` and `note`), matched on the whole page: the element that holds the main results grid. The tile badges' observer watches only that subtree, so a carousel or sponsored strip that renders before the grid can't capture it. The first entry whose match contains a tile wins. With none (or the key absent), the observer narrows to the first tiles' lowest common ancestor, and if a rule's container later fills in, it switches to that within a second. Every tile on the page still gets a badge on the first scan. Added in #65.

**Cart pages (optional keys, #21):**

- `cartRoot`: `{ "selector": "…" }` entries (plus `verified` and `note`), matched on the whole page: the element that holds the cart lines. The Coles trolley is a drawer that exists only while open, so the cart summary watches `<body>` for it to appear and disappear, then reads lines only inside it. On a cart route (`/checkout`) with no match, lines found anywhere on the page are read.
- `cartSummaryAnchor`: where the cart summary docks. `panelAnchor`'s shape; matched inside the cart root first, then on the whole page. With none, the summary is a floating card.
- `priceIs`: `"unit"` (the line price is per unit; the summary multiplies by quantity) or `"line"` (it is already the line total). Absent means unconfirmed, and the summary shows no spend figures. In compatible mode an unknown value reads as absent.

```json
"cartRoot": [{ "selector": "section[data-testid=\"trolley-drawer\"]" }],
"cartSummaryAnchor": [{ "selector": "[data-testid=\"drawer-body-trolley-drawer\"]", "position": "first" }]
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
| `read` | `"text"` | `"text"` (textContent), `"html"` (innerHTML, usually followed by `stripHtml`), `{ "attr": "<name>" }` (`on*` attributes are refused) or `{ "kind": "property", "name": "<name>" }`: a DOM property from a closed allow-list, `value`, `selectedIndex` or `checked` (as `"true"`/`"false"`), for form-control state that has no attribute, such as a select's chosen value. Any other property name is refused |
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
| `[key=value]` | `additionalInfo[title=Ingredients].description` | The one array element whose own property `key` is exactly the string `value` |

`[key=value]` is an exact, case-sensitive string match on one property of one element, and nothing more: no operators (`!=`, `~=`), patterns, quotes, nesting or numbers (`[id=5]` never matches the number 5). `key` uses the same characters as a dotted key; `value` may contain letters, digits, spaces and `_ & / ( ) . , ' % + -`. If no element matches, or **more than one** does, the path doesn't resolve (a duplicated "Ingredients" block is not guessed at).

No other filters, slices, negative indexes, recursive descent or expressions. Only own properties are read, so `constructor` or `length` never resolve.

## Stale script guard

Both retailers are Next.js sites. After a client-side navigation from product A to product B, the ld+json moves on to B but `<script id="__NEXT_DATA__">` still describes A ([retailer-data.md](retailer-data.md#spa-navigation-both-sites)). A `script` rule would then attach A's ingredients and nutrition to B's GTIN.

So on product pages the engine reads a script element only if it can prove the script describes the product in the ld+json:

```json
"scriptIdentity": [
  { "scriptId": "__NEXT_DATA__", "path": "props.pageProps.product.id" }
]
```

Each entry names a script (exactly one of `scriptId` or `scriptType`, as in a `script` alternative) and the path to the product id inside it (1–4 entries, optional `note`). Before a `script` alternative reads an element, the engine resolves every matching entry in that element and compares the result, as a string, with the ld+json sku (from the `sku` field's `jsonld` alternatives, post-processed and checked as usual).

- Equal: the script is read.
- Different: the script is **stale** and is not read. Those fields fall through to their later alternatives (usually `dom`, the rendered panel), or are reported as not found, never filled from the old product. `failures` starts with `{ field: "page", reason: "stale" }`.
- No ld+json sku, no matching `scriptIdentity` entry, or no id at the path: the script is **unverified** and is not read either (`{ field: "page", reason: "unverified" }`). This is deliberate: a remote rules file that leaves out `scriptIdentity` can't switch the guard off, it only stops script reads. It also means a `script` alternative for the product-page `sku` can never be used: a script is read only once the ld+json sku is known, and then the ld+json alternative has already given the value. The bundled rules have none (a test checks this).

The guard runs in code; the rules only say where the id lives. List and cart pages have no `script` alternatives, so they have no guard.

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
| `parsePackSize` | `"500g"`, `"1.25L"`, `"6 x 375mL"` (→ 2250 mL), `"12 pack"` (→ 12 each), `"each"` → `{ value, unit }` with unit `g`, `kg`, `mL`, `L` or `each`. `"approx. 170g"`, `"Approx. 50g (2 pieces)"` and `"170g approx"` give the quantity marked approximate (listed in the result's `approximate`). After the unit only a `( … )` note or plain words may follow; `"500g + 100g"`, ranges and unknown units give nothing. Maps over arrays |
| `titleSuffixPackSize` | The text after the last `\|` in a title, read as `parsePackSize`: `"Coles Baby Spinach \| 120g"` → 120 g (approximate sizes marked as above). No `\|` gives nothing. Maps over arrays |
| `lastNumber` | Last number in the text, never negative: `"/product/nut-bars-180g-8221386"` → 8221386. Maps over arrays |
| `parseNutritionTable` | A nutrition information panel → `{ basis, per100, perServe }` (see below) |
| `colesNutrition` | Coles `product.nutrition` → `{ basis, per100, perServe }` (see below) |
| `woolworthsNutrition` | Woolworths `pdDetails.NutritionalInformation` → `{ basis, per100, perServe }` (see below) |
| `splitAllergenStatement` | `"Contains Egg, Milk<br/>May Contain Sesame"` → both allergen lists (see below) |

**`parseNutritionTable`** takes text lines (cells split by tabs, `|` or 2+ spaces), an array of rows (each an array of cells, or an object whose values are the cells in order), and reads the label in the first cell. A header row mentioning "per 100g/mL" (and optionally "per serve") sets the columns and the basis. Without one, 2 columns are read as label, per 100, but a nutrient row with 3 or more cells, or a header naming only "per serve", rejects the table: the per-100 column would be a guess, and unknown beats a wrong value. Units are converted to kJ, g and mg (sodium). Energy given only in Cal/kcal is left `null`, not converted: unknown stays unknown. The same nutrient row twice with values rejects the table. Use it for rendered tables; for the retailers' JSON use the structured parsers below, which are stricter.

**`colesNutrition` and `woolworthsNutrition`** read the retailers' structured nutrition. Wrong-but-silent values are worse than unknown, so they return nothing (the field is reported `invalid`) for anything they can't account for:

- Per-100 and per-serve are told apart **by heading, never by position**: Coles block `title` (`"Per Serving"`, `"Per 100g/ml"`), Woolworths `Values` key (`"Quantity Per Serving"`, `"Quantity Per 100g / 100mL"`). Any other heading, two blocks of the same kind, or no per-100 block rejects the panel. A missing per-serve block gives `perServe: null`.
- The basis comes from the per-100 heading. Both sites write "100g/ml"; then the serving size decides (g or kg → `100g`, mL or L → `100mL`). If that can't tell, the panel is rejected. Woolworths rows must all give the same `ServingSize`.
- Labels are matched exactly after normalising case, dashes and commas ("Fat - Total", "Fat, Total", "– Saturated", "Sugars - Total", "Energy (kJ)"). Other rows (trans fat, "Energy (Cal)", calcium, added sugars) are ignored. A nutrient stated twice in one block rejects the panel.
- Each value must be a number plus a unit it can convert: kJ for energy (a Cal/kcal value is skipped, never converted), g or mg for the rest, mg or g for sodium. A unit may come from the label ("Energy (kJ)"). No number, a range, a missing or unknown unit (`µg`, `oz`, `%`) rejects the panel. A value given only as a bound (`"LESS THAN 1 g"`, `"<1g"`, `"< 1.0g"`) is `null` for that nutrient; empty or null values, and a bare dash (`"-"`, which Woolworths writes for a nutrient the label doesn't give, often Dietary Fibre), are `null`. A Woolworths panel whose every value is a dash or empty states nothing: the field is reported as not found, not invalid.
- `dietaryFibreG` is present only when the panel has a fibre row.

**`splitAllergenStatement`** reads Coles' single statement, after `stripHtml`: text before "May contain" must start with "Contains" (with or without a colon) and becomes `allergensContains`; text after "May contain" (optionally "traces of") becomes `allergensMayContain`. Both are split like `splitComma`. Either half may be missing; a missing half is reported `not-found` for its field, not `invalid`. It returns nothing for a statement it can't place (no "Contains", two "May contain" markers, or other precautionary wording such as "may be present" or "traces" in the contains half). Use the same alternative, with the same path, on both allergen fields; each takes its own half. On any other field the result is `invalid`.

## Field shapes

After post-processing, each field's value must have the right shape, or the alternative fails as `invalid`:

| Field | Shape |
| --- | --- |
| `sku` | Non-empty string (a number is converted to a string) |
| `gtin` | GTIN-8, -12, -13 or -14 with a valid check digit (`isValidGtin` in `src/contract`). A string is checked exactly as published. A JSON number has lost any leading zeros, so it is left-padded to 13 digits, then 14, and the first that passes the check digit is kept; if neither does, it is dropped |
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

- `loadRules(remote)` picks the rules for later calls and returns `{ rules, source, version, rejected?, skipped? }`. The sync layer fetches the R2 copy and verifies its SHA-256 against the manifest first; `loadRules` only takes the parsed object. It falls back to the bundled rules if the object fails validation, its `rulesVersion` differs from the manifest's, or its `minExtVersion` is newer than the running extension (`loadRules(remote, extVersion)`; by default the manifest version). `skipped` counts remote entries ignored as unknown vocabulary. It never throws.
- `applyRules(doc, retailer, pageType)` returns the fields found and a `failures` list of `{ field, reason }`, where reason is `not-found` (no alternative found anything), `invalid` (something was found but rejected) or `no-rules`; on product pages a first entry `{ field: "page", reason: "stale" | "unverified" }` means a script was skipped by the [stale script guard](#stale-script-guard). A missing field is not always a problem (many products have no HSR); the caller decides what to report. `approximate` (present only when non-empty) lists fields whose value the page gives as approximate, such as `packSize` for `"approx. 170g"`; the value itself is a plain `Quantity`, so the contract is unchanged.
- `applyItemRules(doc, retailer, 'list' | 'cart')` returns one `{ element, fields, failures }` per tile or cart line, so the caller can attach a badge to `element`.
- For incremental work (tile badges on infinite scroll): `itemSelectors(retailer, pageType)` gives the `items` selectors, `readItemFields(element, retailer, pageType, ['sku'])` reads only the named fields inside one item, and `findBadgeAnchor(tile, retailer)` applies `badgeAnchor`, and `resultsContainerSelectors(retailer)` gives the `resultsContainer` selectors.

## Compatibility

Remote rules exist so that a broken selector can be fixed without a store release, so a file published to R2 must keep working in builds older than the vocabulary it uses. The remote copy is therefore parsed in **compatible** mode (`parseRules(data, 'compatible')` in `src/extract/rules-schema.ts`); the bundled file and `pnpm validate:data` use **strict** mode, so typos still fail CI.

- **Unknown keys are ignored.** At any level (top level, retailer, page type, field name, alternative, anchor), a key this build doesn't know is stripped. A new retailer, page type or field simply has no rules in an older build.
- **Unknown vocabulary skips the entry, not the file.** An alternative or anchor that names a `source`, `read` kind, post-processor or `position` this build doesn't have is skipped, and counted in `loadRules(...).skipped`. The remaining alternatives are tried as usual. So put a new-vocabulary alternative *before* one older builds understand. If skipping leaves a list that needs at least one entry (a field's alternatives, `items`) empty, the whole file is invalid and the bundled rules are used.
- **Known keys are validated as strictly as ever.** A wrong type, a bad selector length, an invalid path or a script alternative with both `scriptId` and `scriptType` still rejects the whole file.
- **`minExtVersion`** (optional, top level; a dotted version such as `1.4.0`): a build older than this keeps its bundled rules. Use it for the rare change that additions can't express, such as a known key whose meaning changed. If the running version can't be read, a file with `minExtVersion` is not used.
- **`formatVersion`** stays 1. A build accepts only its own, so bumping it cuts off every older build; prefer `minExtVersion`.

This is still data only (AGENTS.md non-negotiable 3): an older build ignores what it doesn't know and never interprets it. Adding vocabulary (a post-processor, source, position or key) is a code change and a store release; only builds that have it use it.

History: `[key=value]`, `scriptIdentity`, `lastNumber`, `splitAllergenStatement`, `colesNutrition` and `woolworthsNutrition` were added in #51, list `badgeAnchor` in #20, list `resultsContainer`, the `top-right`/`bottom-right` badge positions and compatible mode in #65, and the `property` read kind, `titleSuffixPackSize` and the cart keys `cartRoot`, `cartSummaryAnchor` and `priceIs` in #21. Builds from before #65 parse remote files strictly and reject any file with vocabulary they don't know; until those builds are gone, files published to R2 should use only their vocabulary (or rely on them falling back to bundled rules).

## Status of the bundled rules

The product-page and list-page rules for both retailers were written against the real pages captured in #2 ([retailer-data.md](retailer-data.md)) and are `"verified": true` where `tests/extract/fixtures.test.ts` checks them: `applyRules` / `applyItemRules` on every fixture under `tests/fixtures/<retailer>/` must equal its `expected.json` exactly. `tests/extract/stale-guard.test.ts` simulates an SPA navigation (product B's ld+json with product A's `__NEXT_DATA__`) and checks that nothing of A comes back.

Still `"verified": false`: the `dom` fallbacks on product pages (the rendered panel wasn't captured), `categoryPath`, the `gtin13`/`gtin14`/alternative `offers` and `brand` paths, and and nothing else on cart pages. The Coles and Woolworths cart rules are verified against `tests/fixtures/coles/cart/` and `tests/fixtures/woolworths/cart/` (`tests/extract/cart-fixture.test.ts`, run in happy-dom because linkedom has no select `value` property); both set `priceIs: "line"`, checked on lines with quantity ≥ 2. The Woolworths cart has no `packSize` rule (the size is only the tail of the display name, ambiguous for names such as "204g 10 pack"), so the summary uses the snapshot record's pack size. Coles has no `hsr` rule: no HSR was found in any Coles sample. Generic post-processor tests use synthetic fixtures in `tests/fixtures/synthetic/`, including `generic-rules.json` (the pre-#51 placeholder rules).
