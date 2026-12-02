# Foodish

**What's actually in it.** Foodish is a free browser extension for Coles and Woolworths online. It shows how processed each product is, flags additives with the evidence behind each flag, and tells you how much of your cart's energy comes from ultra-processed food.

The Health Star Rating scores nutrients and ignores processing. Foodish fills that gap with facts you can check.

> **Install:** [Firefox Add-ons](https://addons.mozilla.org/en-AU/firefox/addon/foodish/) · [Chrome Web Store](https://chromewebstore.google.com/detail/paneebnajjfblopiejccagggkehejdic)

## What it does

| Where | What you see |
| --- | --- |
| Product page | Processing level (NOVA 1–4), additives highlighted with their evidence level, your watch-list alerts, a nutrition summary |
| Search and category pages | A coloured badge on each product tile |
| Cart | "38% of this shop's energy comes from ultra-processed food", plus spend, protein, fibre, sugar and unknown items |
| [foodish.fyi](https://foodish.fyi) | A plain-English encyclopaedia of every additive, with citations |

v1 supports Coles and Woolworths on desktop Chrome and Firefox.

## Principles

- **Facts, not verdicts.** Every flag says what was found and how strong the evidence is. You set the thresholds.
- **Show the working.** Every additive links to its sources. The [methodology](docs/methodology.md) and the [evidence data](data/additives.yaml) are public.
- **Private by design.** Lookups run on your device against a synced local copy of the dataset. The server never sees what you browse or buy. Watch-lists never leave your device.
- **Unknown is unknown.** Missing or image-only ingredient data shows as unknown. It is never guessed and never treated as safe.
- **Always check the pack.** Products get reformulated.

## How it works

```
 Your browser                                Foodish servers (Cloudflare)
 ───────────────────────────────────         ───────────────────────────────
 Product page ─► extract ─► compare with      ┌─► Ingest API ─► queue ─► D1
                            local copy        │   (only new or changed data,
                              │               │    on by default, anonymous)
                              ├── unchanged: send nothing
                              └── new/changed ─┘
 Local copy (IndexedDB) ◄── daily sync ◄────── R2: snapshot, deltas, manifest
 Scoring, cart summary, watch-list: all on-device
```

1. You open a product page. The extension reads the product's identity, ingredients, allergens and nutrition from the page.
2. It looks up the product in its local copy of the dataset and scores it on your device.
3. If the product is new or has changed, it sends the product data (never anything about you) with an anonymous token that rotates daily. Contribution is on by default: the welcome screen explains it when you install and lets you turn it off, and you can change it in settings at any time.
4. Changes go live only once independent users agree. Every confirmed change is published at [foodish.fyi/changes](https://foodish.fyi/changes).

### What leaves your device

| Data | When | Linked to you? |
| --- | --- | --- |
| Product record (identity, ingredients, nutrition) | Contribution on (the default, explained on the welcome screen), only when new or changed | No: a token that rotates daily |
| Confirmation that a pending record matches | Contribution on, only for pending records | No: a token that rotates daily |
| Count of page fields the extension failed to read | With your consent, at most hourly, aggregated. Firefox: the optional "technical and interaction data" choice when you install (or later in Add-ons Manager). Chrome: "Send anonymous error counts", on by default and shown on the welcome screen | No |
| Daily dataset download | Daily | Cloudflare sees your IP address, as with any download |

Foodish does not store IP addresses. With each contribution and confirmation, the server keeps a 16-bit value derived from the network part of the IP address (IPv4 /24 or IPv6 /48) and a salt that changes daily, so that one network can't pose as many contributors. Once that day's salt is deleted, the value can't be linked back to a network. These records are deleted after 30 days. Details: [privacy policy](docs/privacy.md#network-values).

What never leaves your device: your cart, your browsing history, your watch-lists, your settings and your install ID.

## Development

Requires Node 22+ (CI uses Node 24) and pnpm.

```sh
pnpm install
pnpm dev              # Chrome, with hot reload
pnpm dev:firefox      # Firefox, with hot reload
pnpm build            # production builds in .output/chrome-mv3 and .output/firefox-mv3
pnpm zip              # store-ready zips for both browsers, plus the AMO sources zip
pnpm test             # unit tests (Vitest)
pnpm typecheck        # TypeScript, strict
pnpm typecheck:contract  # src/contract alone, as the Workers backend sees it
pnpm lint             # Biome lint and format check
pnpm format           # apply Biome fixes
pnpm validate:data    # schema-check data/
pnpm build:icons      # regenerate public/icon/*.png from assets/icon.svg (dev-only; PNGs are committed)
pnpm e2e              # end-to-end tests with the unpacked extension (Playwright)
pnpm store:screenshots # regenerate the store screenshots and promo tile in store/
```

To try a build, load `.output/chrome-mv3` as an unpacked extension in Chrome, or `.output/firefox-mv3/manifest.json` as a temporary add-on in Firefox.

See [AGENTS.md](AGENTS.md) for the repo layout, conventions and the rules that keep the extension store-compliant.

### Releasing

To release, bump the `version` in `package.json`, add a `## <version>` section to [CHANGELOG.md](CHANGELOG.md), and push (merge) to `main`. Once CI passes, `auto-release.yml` tags that commit `v<version>` and publishes a GitHub Release with the Chrome, Firefox and sources zips, using the CHANGELOG section as the notes. Merges that don't change the version do nothing. Store submission then happens automatically from the GitHub Release.

## Contributing

Evidence entries are compiled from regulators' documents and peer-reviewed studies, cited on each entry. They have not been reviewed by a nutrition professional (see [How entries are compiled](docs/methodology.md#how-entries-are-compiled)). Corrections are very welcome: [open an evidence correction](https://github.com/andrewbrereton/foodish-extension/issues/new?template=evidence-correction.yml) with the additive number, the claim, and a citation (a peer-reviewed paper or a regulator's opinion). Qualified dietitians and researchers who would like to review entries are also welcome to open an issue. Code pull requests may not be accepted while v1 takes shape.

Privacy questions: [privacy@foodish.fyi](mailto:privacy@foodish.fyi).

## Funding

Foodish is free, with no ads, affiliate links, brand partnerships or sponsored placements, ever. It is funded by donations.

Donate: https://ko-fi.com/S8R32BNJS6

## Licence

- Extension code: [GPL-3.0](LICENSE)
- Evidence data and methodology (`data/`, `docs/methodology.md`): [CC BY-SA 4.0](data/LICENSE)
