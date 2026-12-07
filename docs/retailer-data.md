# Where Coles and Woolworths keep product data

Findings from live pages captured on 2026-11-30 (issue #2), logged out, in a real Chrome. The Coles trolley and the Woolworths side cart were captured logged in on 2026-12-01 (issue #21). Minimised fixtures are in `tests/fixtures/<retailer>/<page-type>/<name>/` (`page.html` plus `expected.json`). Paths below use the `data/extract-rules.json` vocabulary described in [extract-rules.md](extract-rules.md): `jsonld` paths into the schema.org Product, `script` paths into a script picked by id, and `dom` selectors.

Short version:

- **Both sites are Next.js.** On a full page load, everything we need (where it exists) is in `<script id="__NEXT_DATA__">`. GTIN, SKU, name, brand and price are also in the ld+json Product.
- **Neither site puts a GTIN on list tiles**, and neither cart's DOM has one either.
- **SPA navigation leaves `__NEXT_DATA__` stale.** After a client-side route change, the ld+json updates but `__NEXT_DATA__` still describes the first product loaded. Details below.
- **Some fields can't be expressed in the current rules format** (gaps listed at the end). The current format reads three fields wrongly with no error: Woolworths nutrition, Coles list SKU and Coles cart quantity.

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

### Cart (side drawer)

Captured logged in, with eight lines (17 items) in the cart, on 2026-12-01 (issue #21). Fixture: `tests/fixtures/woolworths/cart/side-cart/`.

- **It's a drawer, not a page.** `/shop/cart` **redirects to `/`**, logged in or not. The header button `button[aria-label="View cart"]` opens the side cart, an Angular component inside the Next.js page: `wow-side-cart-container` > `div.drawer.is-open[role="dialog"][aria-modal="true"]` > `wow-side-cart-products-panel` > `wow-side-cart-panel`. The URL doesn't change.
- **The lines are mounted only while it's open.** `wow-side-cart-container` and its empty `div.drawer` are always in the page, but `wow-side-cart-panel` and every `wow-cart-item` appear on open and go on close. So, as at Coles, the extension reads lines only while the drawer is open (the same `MutationObserver` code). `cartRoot` is `wow-side-cart-panel`.
- **Not in `__NEXT_DATA__`** or any other script tag. The lines come from XHR only: the `TrolleyRequest` part of `GET /api/ui/v2/bootstrap` (`AvailableItems[]`, `UnavailableItems[]`, `RestrictedItems[]`, ...). Rules can't reach it; the DOM has everything needed except pack size.

Lines are `wow-cart-item`, in document order, separated by `hr.separator`. Lines in a promotion ("Pick any at $4.00 each", "Buy 2 or more for $3.50 each") are wrapped in `shared-cart-item-offer-group` > `section.offer-group` > `div.cart-items-container`, so select lines by `wow-cart-item`, not by the group.

| Field | DOM (inside `wow-cart-item`) | API line (`TrolleyRequest.AvailableItems[]`) | Notes |
| --- | --- | --- | --- |
| sku | `a.cart-item-name` `href` + `number` (`"/shop/productdetails/307682/allen-s-retro-party-mix-lollies"`) | `Stockcode` (number) | The stockcode is the first number. The image link has the same `href` |
| gtin | — | — | Not in the DOM |
| name | `a.cart-item-name` | `DisplayName`; `Name` is without the size | `"Allen's Retro Party Mix Lollies 190g"`: name + size, **no `\|`** separator |
| quantity | `input.cartControls-quantityInput` `value` (a DOM **property**: the `type="number"` input has no `value` attribute) | `Quantity`, `QuantityInTrolley` | `aria-label="Quantity"`. Rule: `read: { "kind": "property", "name": "value" }` |
| unit price | — (see price) | `ListPrice` (5) | The DOM shows the unit price only inside promotion text ("Pick any at $4.00 each") |
| line total | `shared-price .price` + `number` | `SalePrice` (7.5 for quantity 3) | **Line total** (`priceIs: "line"`). Visible text is `"$7 . 50"` (dollars, an sr-only `"."`, cents); `textContent` is `"$7.50"`. A `"Was $15.00"` line total sits in the sibling `.price-offer-info`, outside `.price` |
| packSize | tail of the name only (`"190g"`, `"4 pack"`, `"204g 10 pack"`); **no rule** | `PackageSize` (`"190g"`) | No separator, and some tails hold two sizes, so a rule would guess. The summary falls back to the snapshot record's pack size |
| saving | `shared-badge` (`"SAVE $7.50"`) | — (`WasPrice` exists; not checked) | |

Price check: `307682` at quantity 3 showed $7.50, "Was $15.00" ($2.50 each, was $5.00); `317455` at quantity 2 showed $8.00 under "Pick any at $4.00 each"; the eight lines summed to the header button's total and their quantities to its item count. The API's `SalePrice` matched the DOM line total.

The API response also holds the store, delivery, Everyday Rewards and fee details. The fixture keeps none of those (or the drawer's footer, banners and ad slots). The `/shop/checkout` pages weren't viewed.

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

### Trolley (cart)

Captured logged in, with eight lines in the trolley, on 2026-12-01 (issue #21). Fixture: `tests/fixtures/coles/cart/trolley-drawer/`.

- **It's a drawer, not a page.** `/trolley` is a 404. The header button `[data-testid="header-trolley-tablet-up"]` (or `header-trolley` on narrow layouts) opens a MUI drawer: `div[role="dialog"][aria-modal="true"]` > `section[data-testid="trolley-drawer"]`. The URL doesn't change.
- **The drawer is mounted only while open.** Closing it removes every line from the DOM. So the extension can read lines only while the drawer is open, and needs a `MutationObserver` on `body` that watches for `[data-testid="trolley-drawer"]` appearing (and for line changes inside it). With the drawer closed, the header button's `aria-label` still gives the count and total: `"View trolley and checkout. 7 items. $18.80"`.
- **Not in `__NEXT_DATA__`.** No line data in the server HTML. The lines come from `GET /api/bff/trolley/store/<storeId>` (cached by the page's RTK Query store as `bffApi` → `getTrolleyDetails`). The drawer renders from that cache, so quantity changes re-render the lines in place.
- **No GTIN anywhere**, in the DOM or in the API response (its `product` has no gtin field). Cart lines can only be matched by retailer + SKU.

Lines are in document order: "Unavailable items" first, then "Your items". Lines in a multi-buy promotion are wrapped in `div[data-testid="product-in-trolley-complex-promo-<id>"]` > `ul` > `li[data-testid="trolley-complex-promo-<id>"]`, so select lines by the inner element, not by `li`.

| Field | DOM (inside `[data-testid^="trolley-productItem-"]`) | API line (`items[]`, `unavailableItems[]`) | Notes |
| --- | --- | --- | --- |
| sku | `a[data-testid="product_in_trolley__title"]` `id` (`"1499340-trolley-product-title"`) or `select[data-testid="quantity-picker-select"]` `name` (`"1499340-quantity-utils"`), + `number` | `productId` (number) | Also the trailing number of the link `href` and of the item's own `data-testid`. The `id` works on unavailable lines too (they have no select) |
| gtin | — | — | Not present |
| name | `[data-testid="product_in_trolley__title"] h4` | `product.brand` + `product.name` | DOM text is `"Coles Baby Spinach \| 120g"` (brand + name + size, as in ld+json on product pages) |
| quantity | select's chosen value (a DOM **property**, not an attribute) or the sr-only label `"<title> quantity is 1 item"` (**not expressible**, see below) | `quantity` | Unavailable lines have no quantity picker |
| unit price | — (see price) | `unitPrice`; also `product.pricing.now` | |
| line total | `span[data-testid="product-pricing"]` + `number` (`"$3.30"`, also `aria-label="Price $3.30"`) | `itemTotal` | It's the **line total**: see the update below. Unavailable lines show no price |
| packSize | text after the last `" \| "` in the title (**not expressible**, see below) | `product.size` (`"120g"`, `"1Kg"`, `"1 Each"`, `"16 Pack"`) | |
| saving | `.badge-label` (`"$1.00 saved"`) | `itemSaving`; `product.pricing.was` | |
| availability | `[data-testid="product_in_trolley__validation_desc"]` (`"Item is out of stock"`) | `product.availability` (false); the line is in `unavailableItems` | |

The API response also holds the order id, line ids, store, delivery and substitution settings, and totals (`totalPrice` includes unavailable lines; `totalPriceAvailableItems` matches the drawer's "Trolley total"). The fixture doesn't keep any of those.

Running candidate rules over the fixture with `applyItemRules` (items `[data-testid^="trolley-productItem-"]`):

- sku, name and price work.
- **quantity reads the wrong number with no error.** `select` has no `value` attribute in the DOM, and its text is every option. The sr-only label has the quantity as its *last* number, but `number` takes the first, so "Coles Baby Spinach \| 120g quantity is 1 item" gives 120. It needs a DOM read of an element's `value` property (e.g. `read: "value"`) or a `lastNumber` post-processor (also needed for Coles list SKU).
- **packSize fails** (`invalid`), because `parsePackSize` is anchored at the start of the string. It needs an "after last `|`" post-processor, or for `parsePackSize` to accept a trailing size.
- Nothing in the drawer DOM gives the unit price separately from the line total.

**Update (#21):** quantity and packSize are now expressible: `read: { "kind": "property", "name": "value" }` reads the select's chosen value, and `titleSuffixPackSize` parses the text after the last `|` in the title. The bundled Coles cart rules use them and are verified against the fixture (`tests/extract/cart-fixture.test.ts`). The cart keys `cartRoot` (the drawer section) and `cartSummaryAnchor` (the drawer body) drive the cart summary. `priceIs` was left unset until a line with quantity ≥ 2 was seen.

**Update (#21, second capture the same day): the DOM price is the line total** (`priceIs: "line"`). With quantities changed in the trolley, `6979376` (Coles Gold Kiwifruit \| 1 Each) at quantity 14 showed $22.68 ($2.52 saved), `1499340` (Baby Spinach, $3.30 at quantity 1 in the first capture) at quantity 4 showed $10.00 on a promotion, `8638456` at quantity 2 showed $6.00, and every line summed to the header button's total. The fixture gained the quantity-14 line; the chosen quantity isn't in the serialised HTML, so tests set each select's `value` from `expected.json`.

The `/checkout` review page wasn't viewed.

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
- **Cart: no.** Coles has none in the trolley drawer or `/api/bff/trolley/store/<storeId>`; Woolworths has none in the side cart's DOM.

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
8. **API responses** (Woolworths search, `/_next/data`, Coles GraphQL, Coles trolley `/api/bff/trolley/store/<storeId>`, Woolworths cart `/api/ui/v2/bootstrap`) can't be reached by rules. Page globals aren't needed on either site: everything used is in a script tag or the DOM.
9. **Coles cart quantity reads the wrong number with no error** (the pack size from the title). It needs a `value`-property DOM read or a `lastNumber` post-processor. See Trolley above.
10. **Coles cart pack size** is the tail of the title (`"... \| 120g"`). It needs an "after last `|`" post-processor or a `parsePackSize` that finds a trailing size.
11. **Cart lines exist only while the drawer is open.** The items/fields rules can express where lines are, but when to read them (drawer mounted, re-read on change) is code: a `MutationObserver`. `detectPage` can't help, because the drawer opens over any URL (and `/trolley`, which it maps to cart, is a 404).

## Not found or not captured

- **Image-only ingredients (#62):** found at Woolworths: 6076224, Mr Chen's Frozen Korean Style Beef Noodles 650g (fixture `woolworths/product/6076224-mr-chens-beef-noodles`). The ingredients and nutrition panel appear only in the back-of-pack image (`6076224_2.jpg`). The page data has `AdditionalAttributes.ingredients: null`, `nutritionalinformation: null` and `NutritionalInformation: null`, and the rendered page has no ingredient text. That is exactly what a product with no ingredient data at all looks like (Coles 1840186, Woolworths 571556): only the picture differs. So there is no data signal for "image only", and no extract-rule field for it. Reading the image (OCR) is out of scope. The extension therefore never sets `ingredientsIsImage: true`. A product whose page has no ingredient text is contributed with `ingredientsRaw: null` (and nutrients null when the panel is absent too), so the backend can count it as "ingredients missing", and it scores grey/unknown. Coles not checked yet.
- **Woolworths cart pack size:** only the tail of the display name; no rule (see Cart above).
- **HSR at Coles:** absent from every sample.
