# Where Coles and Woolworths keep product data

Findings from live pages captured on 2026-11-30 (issue #2), logged out, in a real Chrome. Minimised fixtures are in `tests/fixtures/<retailer>/<page-type>/<name>/` (`page.html` plus `expected.json`). Paths below use the `data/extract-rules.json` vocabulary described in [extract-rules.md](extract-rules.md): `jsonld` paths into the schema.org Product, `script` paths into a script picked by id, and `dom` selectors.

Short version:

- **Both sites are Next.js.** On a full page load, everything we need (where it exists) is in `<script id="__NEXT_DATA__">`. GTIN, SKU, name, brand and price are also in the ld+json Product.
- **Neither site puts a GTIN on list tiles.** Cart pages weren't captured because Andrew was logged out (details at the end).
- **SPA navigation leaves `__NEXT_DATA__` stale.** After a client-side route change, the ld+json updates but `__NEXT_DATA__` still describes the first product loaded. Details below.
- **Some fields can't be expressed in the current rules format** (gaps listed at the end). The current format reads two fields wrongly with no error: Woolworths nutrition and Coles list SKU.

## Woolworths

### Product page (`/shop/productdetails/<stockcode>/<slug>`)

Scripts on the page: `script#pdp-schema` (ld+json), `script#__NEXT_DATA__`, plus `#content-service-seo` and `#content-xfcf-pagenames` (not useful). `ND` below means `__NEXT_DATA__` → `props.pageProps.pdDetails`.

| Field | Best source | Notes |
| --- | --- | --- |
| sku | `jsonld` `sku` (string) | Also `ND.Product.Stockcode` (number) |
| gtin | `jsonld` `gtin` | Also `ND.Product.Barcode`, with `ND.Product.GtinFormat` (13 or 14). Often a **GTIN-14 with indicator digit 1** (e.g. `19361485000878`), so it may not match the EAN-13 on the pack or Coles' `gtin`. Loose bananas have a GTIN-13 |
| name | `jsonld` `name` + `trim` | Includes the size (`... 40g`). Can have stray spaces (`" Cavendish Bananas  each"`) |
| brand | `jsonld` `brand.name` | Absent for loose produce. `ND.Product.Brand` is the same; `ND.AdditionalAttributes.brand` is lowercased |
| price | `jsonld` `offers.price` (a single object, not an array) | Also `ND.Product.Price` |
| packSize | `ND.Product.PackageSize` + `parsePackSize` | `"40g"`, `"170g"`, `"15 pack"`, `"each"` |
| servingSize | `ND.NutritionalInformation[0].ServingSize` + `parsePackSize` | `"40.0 G"`. `ND.AdditionalAttributes["servingsize-total-nip"]` was null on every sample |
| ingredients | `ND.AdditionalAttributes.ingredients` | Plain text. Some products have runs of spaces where HTML bold tags were stripped (`"Rolled  Oats  (34%)"`), so use `trim` |
| allergensContains | `ND.AdditionalAttributes.allergencontains` + `splitComma` | `"Milk, Soy, Almond"`. `AdditionalAttributes.contains` was always null. `allergystatement` is a **free-from claim** (`"Egg Free,Gluten Free"`), not allergens |
| allergensMayContain | `ND.AdditionalAttributes.allergenmaybepresent` + `splitComma` | `"Tree Nuts, Peanuts, Sesame"` |
| nutrition | `ND.NutritionalInformation[*]` (**not expressible**, see gaps) | Rows `{Name, Values: {"Quantity Per Serving": "696.0kJ", "Quantity Per 100g / 100mL": "1740.0kJ"}, ServingSize, ServingsPerPack}`. There is also `ND.AdditionalAttributes.nutritionalinformation`: a JSON **string** of `{Attributes: [{Name: "Energy kJ Quantity Per 100g - Total - NIP", Value: "1740.0kJ"}, ...]}`, which a path can't parse into |
| hsr | `ND.AdditionalAttributes.healthstarrating` + `number` | A string (`"4"`, `"5"`) or null |
| categoryPath | `ND.PrimaryCategory` / `AdditionalAttributes.sapcategoryname` | Not checked closely |

`ND.Product.AdditionalAttributes` is a near-copy of `ND.AdditionalAttributes`. Use the top-level one.

Samples:

- `6094113` (muesli-type bar): full data.
- `571556` (fresh-cut veg): HSR 4 only; no ingredients, allergens or nutrition in the data or the rendered page.
- `133211` (loose bananas): GTIN-13, HSR 5, no brand.

### Search / list page (`/shop/search/products?searchTerm=...`)

- The server HTML has **no product data**: no ld+json, and `__NEXT_DATA__` has only settings. Tiles are rendered client-side from `POST /apis/ui/Search/products`.
- The search API response is much richer than the DOM: `Products[].Products[]` has `Stockcode`, `Barcode`, `GtinFormat`, `Price`, `PackageSize`, `DisplayName` and the full `AdditionalAttributes` (ingredients, allergens, HSR). Rules can't read XHR responses.
- **Tiles have no GTIN** and no data attributes carrying the stockcode.
  - Tile: `[class*="product-tile_component_product-tile__"]`. Class names are CSS-module hashes, so match on the stable prefix.
  - sku: `a[href*="/shop/productdetails/"]`, `read: {attr: "href"}`, `post: ["number"]`. The stockcode is the first number in `/shop/productdetails/664101/slug`.
  - name: `[class*="product-tile-name_display-name"]`.
  - price: `[class*="lead-price-value"]` + `number` (`"8.00"`).
  - Cup price: `[class*="cup-price"]` (`"$1.71 / 100G"`).

### Cart (`/shop/cart`)

Logged out with an empty cart, `/shop/cart` **redirects to `/`**. The cart is a side drawer (`wow-side-cart-container`, an Angular component). Not captured, so it needs a logged-in session with items.

## Coles

Pages loaded in the browser without any bot challenge. Server-side fetches of coles.com.au are blocked by Incapsula and weren't attempted. Coles builds `__NEXT_DATA__` for a store (a default one for logged-out visitors), so prices are per store.

### Product page (`/product/<slug>-<id>`)

Scripts on the page: one unnamed `script[type="application/ld+json"]` and `script#__NEXT_DATA__`. `CP` below means `__NEXT_DATA__` → `props.pageProps.product`. The same object is also cached at `props.pageProps.initialState.digitalGraphQLApi.queries["GetProductDetails({\"productId\":...})"].data.product`. That key contains `"`, so a path can't address it.

| Field | Best source | Notes |
| --- | --- | --- |
| sku | `jsonld` `sku` (a **number**, converted to string) | Also `CP.id` |
| gtin | `jsonld` `gtin` | EAN-13 (e.g. `9310645487670`). Also `CP.gtin`. **null for loose produce** (bananas) |
| name | `jsonld` `name` | `"Pickers Cheesy Garlic Bread Dippers \| 230g"`: brand + name + `" \| "` + size. `CP.name` is the bare name without brand or size |
| brand | `jsonld` `brand.name` | Also `CP.brand` |
| price | `jsonld` `offers[0].price` (offers is an **array**) | Also `CP.pricing.now`. Out of stock: no `price` in offers and `CP.pricing` is null |
| packSize | `CP.size` + `parsePackSize` | `"230g"`, `"15 Pack"`. Loose produce is `"approx. 170g"`, which `parsePackSize` rejects |
| servingSize | `CP.nutrition.servingSize` + `parsePackSize` | `"100.000000g"` works; `"Approx. 50g (2 pieces)"` doesn't |
| ingredients | `CP.additionalInfo[i].description` where `title == "Ingredients"` (**not expressible**, see gaps) | `additionalInfo` is a list of `{title, description}`, and its order and contents vary per product (Ingredients, Allergen, Dietary, Dimensions, Preparation instructions, Storage instructions). Text may start with `"INGREDIENTS: "` and contain HTML entities and `<br/>` |
| allergens | `additionalInfo` entry with `title == "Allergen"` (**not expressible**) | One string for both lists: `"Contains Egg, Gluten, Milk, Soy, Wheat<br/>May Contain Pine Nut, Sesame"` |
| nutrition | `CP.nutrition.breakdown[*]` (**partly expressible**) | Two blocks: `{title: "Per Serving", nutrients: [{nutrient: "Energy (kJ)", value: "445 kJ", dailyIntakeInfo, nutrientDisplayOrder}]}` and `{title: "Per 100g/ml", ...}`. `breakdown[1].nutrients[*]` + `parseNutritionTable` gets per-100 right on the samples, but relies on index order. Per-serve can't be combined into the same field. Values can be text such as `"LESS THAN 1 g"` |
| hsr | — | **No HSR anywhere** in `__NEXT_DATA__` on any of the four samples. The rendered page wasn't checked for an HSR graphic |
| ingredientsIsImage | — | `CP.imageUris[].type` (only `"default"` seen). No image-only sample found |

Samples:

- `1839540`: full data. The retailer's per-100g energy is wrong (445 kJ, the same as per serve).
- `1422700`: out of stock; allergens include may-contain.
- `1840186`: **no ingredients, allergens or nutrition at all**, in data or panel.
- `409499` (loose bananas): `gtin` null.

### Search / list page (`/search/products?q=...`)

- **No ld+json.** `__NEXT_DATA__` → `props.pageProps.searchResults.results[]` has `id, name, brand, size, pricing.now` for every tile, but **no GTIN**.
- **Tiles have no GTIN.**
  - Tile: `section[data-testid="product-tile"]`.
  - sku: only in the link `a.product__link[href]` = `/product/<slug>-<id>`. The id is the **last** number. `number` returns the first, which is `-180` for `...-180g-8221386`, so SKU is **not expressible** today.
  - name: `.product__title` (truncated with `...` for long names).
  - price: `[data-testid="product-pricing"]` + `number` (`"$5.50"`).
  - Unit price: `.price__calculation_method`.

### Trolley

`/trolley` is a **404 page** (`__NEXT_DATA__.page == "/404"`). `detectPage` currently treats it as a cart. The trolley is a drawer opened from `[data-testid="header-trolley"]`; logged out, it shows a "Log in or sign up" modal. Not captured, so it needs a logged-in session with items.

## SPA navigation (both sites)

Clicking from one product to another is a Next.js client-side route change:

- the ld+json Product **is replaced** with the new product's
- `script#__NEXT_DATA__` **is not**: it keeps the first page's product
- new data arrives as JSON from `/_next/data/<buildId>/<path>.json` (Woolworths `/shop/productdetails/<id>.json`; Coles `/en/product/<slug>.json` plus `/api/graphql/f`)

So after an SPA navigation, `script` rules read the **wrong product**. The extension must either:

- check that `__NEXT_DATA__`'s product id matches the URL/ld+json SKU and treat a mismatch as not-found
- re-fetch the page or the `/_next/data` JSON
- or ask for a reload

Without that check, ingredients and nutrition from the previous product get attached to the new GTIN.

## GTIN on list and cart pages

- **List pages: no.** Neither site exposes a GTIN in tile DOM, and Coles' embedded search results don't include one. Lists can only be matched by retailer + SKU, using a snapshot captured from that product's page.
- Woolworths' search **API** response does carry `Barcode`, but rules can't read XHR.
- **Cart: unknown.** Not captured (logged out, empty).

## What the rules format can't express

These came from running candidate rules over the fixtures with `applyRules` / `applyItemRules`. Silent wrong values are the worst case.

**Update (#51):** gaps 1–7 are now handled: `woolworthsNutrition` and `colesNutrition` (1, 5), `lastNumber` (2), `[title=Ingredients]` path segments (3), `splitAllergenStatement` (4), approximate sizes in `parsePackSize` (6) and the stale script guard with `scriptIdentity` (7). See [extract-rules.md](extract-rules.md). Gap 8 remains.

1. **Woolworths nutrition gives wrong numbers with no error.** `pdDetails.NutritionalInformation[*]` rows are objects whose second value is itself an object. `parseNutritionTable` reads `ServingSize` (`"40.0 G"`) as the value column, giving per100 protein/fat/sugars = 40 and sodium = 40000 mg. It needs a post-processor for `{Name, Values: {...}}` rows, or one that parses the `nutritionalinformation` JSON string.
2. **Coles list SKU is wrong.** It needs "last number" (or "trailing digits of the href") as a post-processor; `number` returns `-180`.
3. **Coles `additionalInfo` lookup by title.** Ingredients and allergens are list entries keyed by `title`, and index positions differ per product (on the no-data samples `additionalInfo[0]` is "Dimensions", which a positional rule returns as the ingredients). It needs a path filter such as `additionalInfo[title=Ingredients].description` or a keyed-lookup post-processor.
4. **Coles allergen split.** One string holds both "Contains ..." and "May Contain ...". It needs a post-processor that splits on the "May Contain" marker and strips the "Contains" prefix.
5. **Coles per-serve nutrition.** Per-100 and per-serve are separate arrays. One path can't combine them, so `perServe` comes out null. It needs either a `[*]` across `breakdown[*].nutrients[*]` (two wildcards, not allowed) or a Coles-shaped nutrition post-processor.
6. **`parsePackSize` rejects `"approx. 170g"` and `"Approx. 50g (2 pieces)"`.** It needs to tolerate an "approx." prefix and trailing text.
7. **SPA staleness.** No rule can say "only if `__NEXT_DATA__` matches the current product". This needs a code-side guard (see above).
8. **API responses** (Woolworths search, `/_next/data`, Coles GraphQL) can't be reached by rules. Page globals aren't needed on either site: everything used is in a script tag.

## Not found or not captured

- **Image-only ingredients:** no example found on either site. Coles 1840186 and Woolworths 571556 simply have none.
- **Carts:** both need a logged-in session with items.
- **HSR at Coles:** absent from every sample.
