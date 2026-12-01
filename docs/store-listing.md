# Store listings: Chrome Web Store and Firefox Add-ons (AMO)

Status: draft, 30 November 2026 (#26). Copy for the developer dashboards, plus the decisions behind the privacy answers. Everything here must stay consistent with [privacy.md](privacy.md) and the built manifest.

Privacy policy URL (both stores): <https://foodish.fyi/privacy> (rendered from `docs/privacy.md`).
Homepage: <https://foodish.fyi>. Support: <https://github.com/andrewbrereton/foodish-extension/issues>. Privacy contact: <privacy@foodish.fyi>.
Licence (AMO): GPL-3.0-only. Category: Chrome "Shopping"; AMO "Shopping".

## Name

Foodish

## Short description

Chrome "summary" (132 characters max) and AMO "summary" (250 max). 121 characters:

> Shows how processed each product is, its additives with the evidence behind them, and nutrition, on Coles and Woolworths.

## Detailed description

> Foodish adds facts to the Coles and Woolworths websites while you shop online.
>
> On a product page it shows:
> • the processing level, NOVA group 1 to 4
> • each additive, with its evidence level and links to the research and regulator documents behind it
> • a nutrition summary per 100 g
> • alerts for ingredients on your own watch-lists
>
> On search and category pages, each product gets a badge with a text label. In the cart, Foodish shows how much of the shop's energy (kJ) comes from ultra-processed food, plus spend, protein, fibre and sugar, and lists the items it has no data for.
>
> Facts, not verdicts. Every flag says what was found and how strong the evidence is. You choose the thresholds. If ingredients are missing or shown only as an image, the product is marked unknown, never guessed.
>
> Private by design. Scoring runs on your device against a local copy of the product dataset, downloaded once a day. Your cart, browsing history, watch-lists and settings never leave your device.
>
> Contribution. When a product is new to Foodish or its label has changed, the extension can send the product facts (ingredients, allergens, nutrition, pack size) with a token that changes daily. Nothing about you is sent. Contribution is on by default, and you can turn it off on the welcome screen or in settings at any time. Changes go live only after independent users agree. With your permission, Foodish also sends anonymous counts of page fields it could not read, so broken pages get fixed quickly.
>
> Always check the pack: products get reformulated.
>
> Free, open source (GPL-3.0), and funded by donations. No ads, affiliate links or sponsored placements.
>
> Methodology and evidence: https://foodish.fyi
> Privacy policy: https://foodish.fyi/privacy
> Source code: https://github.com/andrewbrereton/foodish-extension

Foodish is not affiliated with Coles or Woolworths. Consider adding that line to both listings; the retailer names are used descriptively only.

## Single-purpose statement (Chrome)

> Foodish shows the processing level, additives (with their evidence) and nutrition of grocery products on the Coles and Woolworths websites, so shoppers can see what is in a product while they shop online.

Everything else the extension does (daily dataset sync, contributions, failure counts) serves that purpose: it keeps the product data the descriptions rely on complete and current.

## Permission justifications

From the built manifests (`pnpm build`, `.output/chrome-mv3/manifest.json` and `.output/firefox-mv3/manifest.json`, checked 30 November 2026 after #46). Both declare `permissions: ["alarms", "storage"]` and the four HTTPS host permissions below; the content scripts match only the two retailer patterns. No `tabs`, `scripting`, `webRequest`, `cookies` or `<all_urls>`.

| Permission | Justification |
| --- | --- |
| `alarms` | Schedules the once-a-day download of the product dataset (with up to three retries after a failure) and the hourly send of extraction-failure counts. The Manifest V3 service worker can't keep timers running, so alarms are needed. |
| `storage` | Stores the install ID, settings (including the "Send anonymous error counts" choice) and watch-lists in extension storage on the device, and holds unsent failure counts in session storage so a service-worker restart doesn't lose them. |
| `https://*.coles.com.au/*` | The content script reads the product, search and cart pages the user opens on Coles to show processing level, additives and nutrition on those pages. |
| `https://*.woolworths.com.au/*` | The same, for Woolworths. |
| `https://data.foodish.fyi/*` | Downloads Foodish's own product dataset, its daily updates and the page-reading rules (data files only, checked against SHA-256 checksums). |
| `https://api.foodish.fyi/*` | Sends product contributions and confirmations (when contribution is on) and, with the user's consent, anonymous extraction-failure counts to Foodish's own API. |

Remote code (Chrome): **No, I am not using remote code.** All logic ships in the package. The downloaded files (dataset, deltas, `extract-rules.json`) are JSON data, validated with zod, never executed.

Note: AMO requires source code for minified bundles. WXT's Firefox build is minified, so submit the sources zip that `pnpm zip` produces for Firefox, with build steps (`pnpm install && pnpm build`, Node 22+).

## Chrome Web Store privacy practices

Category names below are from the Privacy practices tab as I know it; recheck the exact labels in the dashboard when filling it in.

### Data types collected

| Category | Answer | Why |
| --- | --- | --- |
| Personally identifiable information | No | No name, email, address, account or login |
| Health information | No | Product nutrition is about products, not the user |
| Financial and payment information | No | Prices and cart contents are not sent |
| Authentication information | No | |
| Personal communications | No | |
| Location | No | No geolocation. IP addresses are not stored. Confirmation records keep a 16-bit value derived from the network prefix and a daily salt, which can't be linked back to a network once the salt is deleted (privacy.md, "Network values"). |
| Web history | **No** (decision for Andrew, see below) | No URLs, titles or visit lists are sent |
| User activity | No | No clicks, keystrokes or scrolling. Failure counts are aggregated per field, with no user or page attached, and sent only while the "Send anonymous error counts" setting is on (the default, shown on the welcome screen). |
| Website content | **Yes** | Contributions contain text read from product pages: ingredients, allergens, nutrition, name, brand, pack size, HSR, category |

**Judgement call: Web history.** A contribution names a retailer and product number and carries `extractedAt` and a token that is stable for one day, so it implies "a page for product X was opened at time T". It is sent only for new or changed products, has no URL, and can't be linked across days. I recommend declaring **Website content** only and saying the rest plainly in the privacy policy (done). If a reviewer pushes back, adding **Web history** is the safe fallback. The same reasoning applies to Firefox's `browsingActivity` below.

### Certifications (tick all three)

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

All three are true: Cloudflare processes data only as Foodish's service provider, and data is used only to keep the product dataset current.

## Firefox: `data_collection_permissions`

### What Mozilla currently requires (checked 30 November 2026)

Sources: [Firefox built-in consent for data collection and transmission](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/) and [Add-on Policies](https://extensionworkshop.com/documentation/publish/add-on-policies/). (An updated policy, [preview](https://extensionworkshop.com/documentation/publish/add-on-policies-preview-2026-12/), takes effect on 1 December 2026; the consent sections read the same.)

- **All new extensions** submitted from 3 November 2025 must use the built-in consent system (`browser_specific_settings.gecko.data_collection_permissions`). It is supported in Firefox desktop 140 and later. Older Firefox versions need a custom consent screen instead.
- Categories. Personal data: `personallyIdentifyingInfo`, `healthInfo`, `financialAndPaymentInfo`, `authenticationInfo`, `personalCommunications`, `locationInfo`, `browsingActivity`, `websiteContent`, `websiteActivity`, `searchTerms`, `bookmarksInfo`. Plus one non-personal category: `technicalAndInteraction` (device and browser info, extension usage and settings, crash and error reports).
- **`technicalAndInteraction` must be optional. It "cannot be required."** Unlike other optional categories, Firefox shows it in the install prompt as a toggle the user can switch off, and the add-on must work fully if they do. The policy says the same: the user must be able to opt out of interaction data during the initial consent, and "the add-on functionality must not be restricted if the user declines".
- `required` categories are shown at install and must be accepted to install. `optional` categories are off by default (except `technicalAndInteraction`, which is toggled at install) and are requested later with `permissions.request()` from a user action. Users can change them in `about:addons`.
- `"required": ["none"]` means nothing is collected without consent. It must be used when only optional data is collected.
- Mozilla's definition of transmission covers any data "collected, used, transferred, shared, or handled outside of the add-on". There is no exemption for data sent to the developer's own server.

### What this means for Foodish (implemented in #46)

1. **Failure counts are `technicalAndInteraction` data, optional on Firefox.** `src/telemetry/consent.ts` (`canSendTelemetry()`) reads `browser.permissions.getAll()`, whose result has a `data_collection` array in Firefox 140+, and allows sending only if it includes `technicalAndInteraction`. A missing `data_collection` key (no built-in consent) counts as no. The check runs when a failure is recorded and again before each hourly send; without consent, counts are not recorded and pending ones are discarded unsent. Firefox shows the toggle at install, so the user keeps control without an extra screen.
2. **Chrome uses a setting for the same choice.** Chrome's policy doesn't require it, but for one behaviour on both browsers, failure counts are gated on a "Send anonymous error counts" setting in `storage.local` (`foodish:telemetry:sendErrorCounts`), on by default and disclosed on the consent screen (#19) and changeable in the popup (#22).
3. **Contributions are `websiteContent`, declared as required.** This matches #18 (contribution on by default). Firefox shows it in the install prompt, and installing means accepting it. The in-extension toggle can still turn contribution off; "required" only means the add-on may collect it. The alternative, `optional`, would make contribution off by default on Firefox and need a `permissions.request()` click to turn on, which contradicts #18 on Firefox only.
4. **`strict_min_version: "140.0"`** under `gecko`, so the built-in consent prompt always applies and no separate custom consent flow is needed for Firefox 139 and earlier. (Mozilla's guidance: "it must display a custom data collection experience" for older versions.)

The built Firefox manifest (`wxt.config.ts`):

```json
"browser_specific_settings": {
  "gecko": {
    "id": "foodish@foodish.fyi",
    "strict_min_version": "140.0",
    "data_collection_permissions": {
      "required": ["websiteContent"],
      "optional": ["technicalAndInteraction"]
    }
  }
}
```

### AMO listing fields

- Summary: the short description above.
- Description: the detailed description above.
- Privacy policy: link to <https://foodish.fyi/privacy> (or paste the text).
- Data collection disclosure: shown automatically from the manifest.
- Source code: upload the sources zip (the build output is minified).
- Notes to reviewer: "Built with WXT (Vite). `pnpm install && pnpm build`; output in `.output/firefox-mv3`. Remote files from data.foodish.fyi are JSON data only (selectors and product records), validated with zod; no remote code."

## Screenshots (to capture later)

Chrome: 1280×800 (or 640×400), PNG or JPEG, up to 5, plus a 440×280 small promo tile. AMO: at least one, 1280×800 recommended. Use real pages at 100% zoom with a neutral product mix, and no personal details (no account name, address or order history visible).

1. **Product page panel (Coles):** NOVA group, additives with evidence levels and links, nutrition summary.
2. **Product page panel (Woolworths):** a product with a watch-list alert, showing the text label alongside the colour.
3. **Search results with tile badges:** a mix of green, amber, red and grey (unknown) badges, each with its text label.
4. **Cart summary:** "X% of this shop's energy comes from ultra-processed food", with spend, protein, fibre and sugar, and the unknown-items count.
5. **Welcome and consent screen:** what leaves the device, with the contribution choice.
6. (AMO extra, optional) **Popup:** sync status, settings and watch-lists.
7. Small promo tile (Chrome, 440×280): logo and "What's actually in it".

Captions, one line each, neutral: for example "Processing level and additive evidence on the product page".
