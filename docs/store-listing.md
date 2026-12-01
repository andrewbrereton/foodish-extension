# Store listings: Chrome Web Store and Firefox Add-ons (AMO)

Status: final for v1.0.0, 2 December 2026 (#26, #82). This is the copy for both developer dashboards, ready to paste. The step-by-step order, and which file goes where, is in [release-checklist.md](release-checklist.md). Everything here must stay consistent with [privacy.md](privacy.md) and the built manifests. If either changes, update this file in the same PR.

## Common fields

| Field | Value |
| --- | --- |
| Name | Foodish |
| Version | 1.0.0 (from `package.json`; WXT writes it into both manifests) |
| Category | Chrome: **Shopping** (in the Lifestyle group). AMO: **Shopping** |
| Language | English |
| Homepage / website | <https://foodish.fyi> |
| Support URL | <https://github.com/andrewbrereton/foodish-extension/issues> |
| Support / contact email | privacy@foodish.fyi |
| Privacy policy URL | <https://foodish.fyi/privacy/> (rendered from `docs/privacy.md`) |
| Licence (AMO) | GNU General Public License v3.0 (GPL-3.0-only) |
| Price | Free. No in-app purchases. |

## Summary (132 characters max)

Chrome calls it the "summary" (132 characters max) and so does AMO (250 max). Use the same text on both. 121 characters:

```text
Shows how processed each product is, its additives with the evidence behind them, and nutrition, on Coles and Woolworths.
```

The manifest `description` (shown in the browser's extensions page) is separate and stays as built: "What's actually in it: processing level and additive evidence for Coles and Woolworths online."

## Description

Plain text. Chrome keeps line breaks; AMO accepts the same text (its limited Markdown leaves it unchanged).

```text
Foodish adds facts to the Coles and Woolworths websites while you shop online.

On a product page it shows:
• the processing level, NOVA group 1 to 4
• each additive, with its evidence level and links to the research and regulator documents behind it
• a nutrition summary per 100 g and per serve
• alerts for additives on your own watch-list

On search and category pages, each product gets a badge with a shape and a text label. In the trolley or cart, Foodish shows how much of the shop's energy (kJ) comes from ultra-processed food, plus spend, protein, fibre and sugar, and lists the items it has no data for.

Facts, not verdicts. Every flag says what was found and how strong the evidence is. You choose the thresholds. If ingredients are missing or shown only as an image, the product is marked unknown, never guessed.

Private by design. Scoring runs on your device against a local copy of the product dataset, downloaded once a day. Your cart, browsing history, watch-lists and settings never leave your device.

Contribution. When a product is new to Foodish or its label has changed, the extension sends the product facts (ingredients, allergens, nutrition, pack size) with a token that changes daily. Nothing about you is sent. Contribution is on by default, and you can turn it off on the welcome screen or in settings at any time. Changes go live only after independent users agree. With your permission, Foodish also sends anonymous counts of page fields it could not read, so broken pages get fixed quickly.

Always check the pack: products get reformulated.

Free, open source (GPL-3.0) and funded by donations. No ads, affiliate links or sponsored placements. Foodish is not affiliated with, or endorsed by, Coles or Woolworths.

Methodology and evidence: https://foodish.fyi
Privacy policy: https://foodish.fyi/privacy/
Source code: https://github.com/andrewbrereton/foodish-extension
```

## Single-purpose statement (Chrome)

```text
Foodish shows the processing level, additives (with their evidence) and nutrition of grocery products on the Coles and Woolworths websites, so shoppers can see what is in a product while they shop online.
```

Everything else the extension does (daily dataset sync, contributions, failure counts) serves that purpose: it keeps the product data behind the descriptions complete and current.

## Permission justifications

From the built manifests (`.output/chrome-mv3/manifest.json` and `.output/firefox-mv3/manifest.json`, v1.0.0, checked 2 December 2026). Both declare `permissions: ["alarms", "storage"]` and the four HTTPS host permissions below. The content scripts match only the two retailer patterns. There is no `tabs`, `scripting`, `webRequest`, `cookies`, `activeTab` or `<all_urls>`. Chrome asks for one justification per permission. Paste each one into its box.

| Permission | Justification |
| --- | --- |
| `alarms` | Schedules the once-a-day download of the product dataset (with up to three retries after a failure) and the hourly send of extraction-failure counts. The Manifest V3 service worker can't keep timers running, so alarms are needed. |
| `storage` | Stores the install ID, settings (including the "Send anonymous error counts" choice) and watch-lists in extension storage on the device, and holds unsent failure counts in session storage so a service-worker restart doesn't lose them. |
| Host permission `https://*.coles.com.au/*` | The content script reads the product, search and trolley pages the user opens on Coles to show processing level, additives and nutrition on those pages. |
| Host permission `https://*.woolworths.com.au/*` | The same, for Woolworths. |
| Host permission `https://data.foodish.fyi/*` | Downloads Foodish's own product dataset, its daily updates and the page-reading rules: data files only, checked against SHA-256 checksums. |
| Host permission `https://api.foodish.fyi/*` | Sends product contributions and confirmations (when contribution is on) and, with the user's consent, anonymous extraction-failure counts to Foodish's own API. |

Chrome shows a single "Host permission justification" box. Paste this into it:

```text
https://*.coles.com.au/* and https://*.woolworths.com.au/*: the content script reads the product, search and trolley pages the user opens on these two grocery sites to show processing level, additives and nutrition on those pages. https://data.foodish.fyi/*: downloads Foodish's own product dataset, daily updates and page-reading rules (JSON data only, checked against SHA-256 checksums). https://api.foodish.fyi/*: sends product contributions and confirmations (when contribution is on) and, with consent, anonymous extraction-failure counts to Foodish's own API. No other sites.
```

## Remote code

Chrome question "Are you using remote code?": **No, I am not using remote code.**

```text
All JavaScript ships in the package. The extension downloads only JSON data from https://data.foodish.fyi: a product dataset, daily deltas and extract-rules.json (CSS selectors and data paths for reading the retailer pages). Each file is checked against a SHA-256 checksum from the manifest and validated against a fixed schema (zod). Nothing downloaded is executed or interpreted as code: Foodish never builds code from strings or remote data, and there is no remote script or expression language. (Store validators may flag a `Function("")` call inside the zod library, which only detects whether eval is permitted, and Preact's `dangerouslySetInnerHTML` code path, which Foodish never uses.)
```

The same statement goes in the AMO "Notes to reviewer" (below). AGENTS.md non-negotiable 3 keeps it true.

## Chrome Web Store: Privacy practices tab

### Data usage ("What user data do you plan to collect from users now or in the future?")

| Category | Tick? | Why |
| --- | --- | --- |
| Personally identifiable information | No | No name, email, address, account or login |
| Health information | No | Product nutrition is about products, not the user |
| Financial and payment information | No | Prices and cart contents are not sent |
| Authentication information | No | No accounts |
| Personal communications | No | |
| Location | No | No geolocation. IP addresses are not stored. Each contribution and confirmation keeps a 16-bit network value derived from the IP prefix and a daily salt, used only against data poisoning. It can't be linked back to a network once the salt is deleted (privacy.md, "Network values"). |
| Web history | **No** (decision for Andrew, see below) | No URLs, titles or visit lists are sent |
| User activity | No | No clicks, keystrokes or scrolling. Failure counts are aggregated per field, with no user or page attached, and sent only while "Send anonymous error counts" is on (the default, shown on the welcome screen) |
| Website content | **Yes** | Contributions contain text read from product pages: ingredients, allergens, nutrition, name, brand, pack size, HSR and category |

**Judgement call: Web history.** A contribution names a retailer and product number, and carries `extractedAt` and a token that is stable for one day, so it implies "a page for product X was opened at time T". It is sent only for new or changed products, has no URL and can't be linked across days. The recommendation is to declare **Website content** only and say the rest plainly in the privacy policy (done). If a reviewer pushes back, adding **Web history** is the safe fallback. The same reasoning applies to Firefox's `browsingActivity`.

### Certifications (tick all three)

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

All three are true. Cloudflare processes data only as Foodish's service provider, and the data is used only to keep the product dataset current.

Privacy policy field: `https://foodish.fyi/privacy/`

## Firefox: data collection (built into the manifest)

AMO shows the data-collection disclosure from the manifest, so there's nothing to type in. The Firefox v1.0.0 manifest, as built:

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

- **`websiteContent`, required:** product contributions (text read from product pages). Firefox shows it in the install prompt, and installing means accepting it. The in-extension toggle can still turn contribution off; "required" only means the add-on may collect it. Declaring it `optional` instead would make contribution off by default on Firefox only, which contradicts #18.
- **`technicalAndInteraction`, optional:** extraction-failure counts. Mozilla says this category "cannot be required". Firefox shows it as a toggle in the install prompt, and the extension works fully without it. `canSendTelemetry()` (`src/telemetry/consent.ts`) reads `browser.permissions.getAll().data_collection` and sends nothing unless it includes `technicalAndInteraction`.
- **`strict_min_version: "140.0"`:** built-in data consent needs Firefox 140 or later, so no custom consent flow is needed for older versions. Desktop only: there is no `gecko_android` key, so leave Firefox for Android unticked.
- Not declared, deliberately: `browsingActivity` (see the Web history judgement above), `locationInfo` (the network value isn't location; see above) and `personallyIdentifyingInfo`.

Sources: [Firefox built-in consent for data collection and transmission](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/) and [Add-on Policies](https://extensionworkshop.com/documentation/publish/add-on-policies/) (checked 30 November 2026). All new extensions submitted from 3 November 2025 must use the built-in consent keys.

## AMO-only fields

- **Source code:** yes, required. The build is bundled and minified. Upload `foodish-extension-1.0.0-sources.zip`, which includes `SOURCE_README.md` with the exact build steps (Node 24, pnpm 10.11.1, `pnpm install --frozen-lockfile && pnpm zip:firefox`). A rebuild from that zip gives files identical to the submitted package; this was checked on macOS and Linux.
- **Notes to reviewer:**

```text
Built with WXT (Vite/Rolldown). Exact steps are in SOURCE_README.md at the root of the source zip: Node 24, pnpm 10.11.1, then `pnpm install --frozen-lockfile && pnpm zip:firefox`. The unpacked output in .output/firefox-mv3 matches the submitted package file for file.

No remote code: the extension downloads only JSON data from https://data.foodish.fyi (a product dataset and extract-rules.json, which holds CSS selectors and data paths). Each file is checked against a SHA-256 checksum and validated with zod. Nothing downloaded is executed.

Content scripts run only on https://*.coles.com.au/* and https://*.woolworths.com.au/*. Data collection: websiteContent (required; product facts, contribution can be switched off in settings) and technicalAndInteraction (optional; anonymous counts of page fields that could not be read). Privacy policy: https://foodish.fyi/privacy/

To test: open any product page on https://www.coles.com.au or https://www.woolworths.com.au (no login needed). The Foodish panel appears below the product's price and buy button.
```

- **Version release notes:** "First public release."
- **Tags (optional):** shopping, food, nutrition, groceries, privacy.

## Screenshots and artwork

All under `store/`, generated by `pnpm store:screenshots` (see `store/screenshots/capture.spec.ts`). They use synthetic, unbranded pages with made-up products, in light mode. There are no retailer logos or names on screen, and no personal details.

| File | Size | Chrome | AMO | Caption (AMO; optional elsewhere) |
| --- | --- | --- | --- | --- |
| `store/screenshots/1-product-panel.png` | 1280×800 | Screenshot 1 | Screenshot 1 | Processing level, additives with their evidence, and nutrition on the product page |
| `store/screenshots/2-list-badges.png` | 1280×800 | Screenshot 2 | Screenshot 2 | A badge with a shape and a text label on every product in search results |
| `store/screenshots/3-cart-summary.png` | 1280×800 | Screenshot 3 | Screenshot 3 | How much of the shop's energy comes from ultra-processed food |
| `store/screenshots/4-popup.png` | 1280×800 | Screenshot 4 | Screenshot 4 | Your watch-list, thresholds and data choices, kept on your device |
| `store/screenshots/5-onboarding.png` | 1280×800 | Screenshot 5 | Screenshot 5 | The welcome screen explains exactly what leaves your device |
| `store/promo-tile-440x280.png` | 440×280 | Small promo tile | (not used) | |
| `public/icon/128.png` | 128×128 | Store icon | (taken from the package) | |

Chrome allows up to 5 screenshots (1280×800 or 640×400) and requires the small promo tile. The marquee (1400×560) is optional and not provided. AMO takes the icon from the package. Its screenshots are optional, with 1280×800 recommended.
