# AGENTS.md — foodish-extension

Guidance for AI coding agents (Claude Code and others) working in this repo. Read it fully before changing anything.

## What this is

Foodish is a browser extension (Chrome and Firefox desktop, MV3) for coles.com.au and woolworths.com.au. It reads product pages the user opens, scores products on the device (NOVA processing level, additive evidence level, nutrition), and summarises the cart. It syncs a read-only product dataset daily and contributes new or changed product data. Contribution is on by default: the install-time consent screen explains it and lets the user turn it off, as can the settings later.

- **This repo is public** (GPL-3.0). Never commit secrets, backend thresholds, private URLs or anything from the private `foodish-web` repo.
- **Sister repo:** `andrewbrereton/foodish-web` (private) holds the Cloudflare backend (Ingest Worker, queue consumer, cron, D1) and the Astro site for foodish.fyi. It consumes `data/` and `src/contract/` from this repo as a git submodule.
- **Spec:** "Foodish — v1 Spec" (a Claude Doc owned by Andrew). Andrew is the owner and sole maintainer. Ask him when the spec and an issue disagree.

## Non-negotiables

Breaking any of these is a bug, whatever the issue asks for.

1. **Privacy.** Cart contents, browsing history, watch-lists, settings and the install ID never leave the device. The only network calls are: GET manifest, snapshot, deltas and extract rules from R2; POST contributions to `https://api.foodish.fyi/v1/contribute` and confirmations to `https://api.foodish.fyi/v1/confirm` (only while contribution is on: on by default, with a consent screen; see `src/contribute/sender.ts`); POST anonymous extraction-failure counts to `https://api.foodish.fyi/v1/failures` (at most hourly, and only with consent, independent of the contribution setting: on Firefox the optional `technicalAndInteraction` data-collection permission, on Chrome the "Send anonymous error counts" setting, on by default. Gate with `canSendTelemetry()` in `src/telemetry/consent.ts`). Adding any other call needs Andrew's explicit sign-off in the issue.
2. **Unknown is unknown.** Missing, unparseable or image-only ingredient data scores **grey/unknown**. Never default to green, never guess.
3. **No remote code (Chrome MV3 policy).** All logic ships in the package. Remote files (`extract-rules.json`, snapshot, deltas) are *data only*: selectors and data paths. Never add `eval`, `new Function`, remote scripts, or a rules format that amounts to an interpreter (conditionals, loops, expressions, transforms chained as a language).
4. **Read what the user sees.** Content scripts read only the page the user has open. No background fetching of retailer pages, except the future opt-in active-verification feature.
5. **Facts, not verdicts.** UI copy is neutral and factual, like a reference book. No "bad", "toxic", "avoid", "junk", "chemicals". State what was found and the evidence level, with a link.
6. **Never put extracted or remote strings into `innerHTML`** (or `dangerouslySetInnerHTML`). Render text nodes only.
7. **Colour never carries meaning alone.** Every badge has a text label or a distinct shape too.
8. **Host permissions stay minimal and HTTPS-only:** `https://*.coles.com.au/*`, `https://*.woolworths.com.au/*`, and Foodish's own API and R2 domains. Nothing else.
9. **Firefox data consent matches what is sent.** `wxt.config.ts` declares `data_collection_permissions` with `required: ["websiteContent"]` (contributions) and `optional: ["technicalAndInteraction"]` (failure counts), and `strict_min_version: "140.0"`. `technicalAndInteraction` can never be required, and the extension must work fully if it is declined. Any new kind of data sent needs a matching category here and in `docs/privacy.md`.

## Stack

- [WXT](https://wxt.dev) (Vite-based, cross-browser MV3), TypeScript in strict mode, pnpm
- Vitest for unit tests; Playwright for end-to-end tests with the unpacked extension
- zod for every schema that crosses a boundary (remote data in, contributions out)
- IndexedDB (via `idb`) for the local snapshot
- UI: **Preact** (decided in #1). It adds a few kB to the bundle, uses JSX with plain TypeScript tooling (no compiler plugin; `tsconfig.json` sets `jsxImportSource: "preact"`), and renders into any container, including a shadow root. Content-script UI renders inside a Shadow DOM so retailer CSS can't leak in or out: use `mountShadowUi()` from `src/ui/mount.tsx`, which wraps WXT's `createShadowRootUi`. Popup and onboarding pages use Preact directly. Import project code with the `@/` alias (the repo root), e.g. `@/src/ui/mount`.
- Biome for lint and format (`biome.json`; Markdown is excluded). Run `pnpm format` to apply fixes.

## Layout (target; created by the scaffold issue)

```
entrypoints/
  background.ts           sync scheduler, contribution sender, message hub
  coles.content.ts        page detection + extraction + panel/badges for Coles
  woolworths.content.ts   same for Woolworths
  popup/                  settings, watch-lists, sync status
  onboarding/             install-time consent screen (Firefox requires one; Chrome uses the same)
src/
  contract/               zod schemas shared with the backend: contribution, confirmation,
                          manifest, snapshot record, delta; content_hash. Source of truth for
                          the wire format (see src/contract/README.md).
  extract/                JSON-LD identity + embedded page data → ExtractedProduct
  parse/                  ingredient text → tokens; additive name/number resolution
  evidence/               additives.yaml schema (zod) and the build-time lookup index
  score/                  NOVA classifier, evidence levels, colour rules, cart metrics
  store/                  IndexedDB snapshot, manifest/delta sync, settings, watch-lists
  contribute/             compare-with-local, contributor token, send
  telemetry/              anonymous extraction-failure counts: reportFailure(), hourly flush,
                          canSendTelemetry() consent gate
  ui/                     panel, tile badge, cart summary components
data/                     CC BY-SA 4.0 (see data/LICENSE)
  additives.yaml          the evidence file: one entry per additive (INS number)
  nova-markers.yaml       UPF marker classes and ingredients
  extract-rules.json      bundled default rules; the R2 copy overrides it at runtime
  presets.yaml            watch-list presets (synthetic dyes, sulphites, benzoates, …)
  fortificants.yaml       vitamins and minerals that are neutral for NOVA
  preambles.yaml          leading non-ingredient sentences ("Made in Australia …")
docs/
  methodology.md          public methodology: NOVA rules, evidence ladder, thresholds, cart formula
tests/
  fixtures/               minimised page excerpts per retailer and page type (see below)
```

## Key behaviours (from the spec)

- **Identity** comes from the page's `<script type="application/ld+json">` schema.org Product: GTIN, SKU, name, brand, offers/price. **Ingredients, allergens, nutrition, pack and serving size, HSR** come from the site's embedded page data or the rendered panel, via `extract-rules.json`.
- **content_hash** = SHA-256 of the normalised ingredients, allergens, nutrition and pack size. Normalisation trims whitespace and unifies case and punctuation. It **never reorders** anything, because ingredient order matters. The backend computes the same hash, so changes need golden-test updates in both repos. It lives in `src/contract/`; the exact algorithm is in `src/contract/README.md`.
- **Compare flow** on a product page: same hash and confirmed → send nothing; same hash and pending → send a `match` confirmation; different hash → send a contribution (which also counts as `differ` against the pending version); not in the snapshot → send a contribution. Only while contribution is on (the default; the user can turn it off on the consent screen or in settings).
- **Contributor token** = HMAC-SHA256(key = daily_salt from `manifest.json`, message = install_id). The install ID itself is never sent.
- **Additives** may be declared by name, number or both ("Emulsifiers (Soy Lecithin)", "colour (102)", "Acidity Regulator (Malic Acid)"). The parser must resolve names, aliases and numbers to one INS entry.
- **NOVA 4** if any UPF marker is present. A single-ingredient fresh product is NOVA 1 by category.
- **Colours (defaults, user-adjustable):** green = NOVA 1–3 and no additive at level ≥2; amber = NOVA 4 or any level-2 additive; red = any level-3 additive or watch-list hit; grey = unknown.
- **Cart headline** = Σ(kJ/100 g × pack size × qty) for NOVA 4 items ÷ the same over all items with known data. Unknown items are excluded from percentages and shown separately.

## Evidence data rules (`data/`)

- Every claim in `additives.yaml` needs a citation: a peer-reviewed paper (DOI preferred) or a regulator's document (FSANZ, EFSA, FDA, IARC). No blogs, news or secondary summaries as primary sources.
- Evidence level: 3 = controlled human trials show an adverse effect; 2 = prospective human cohorts show associations; 1 = animal or lab evidence only; 0 = no concerns found in the reviewed literature. Regulatory status is shown as separate badges, never folded into the level.
- Agents may **draft** entries. `reviewed_by: null` means "not reviewed by a named expert"; there is no named reviewer (decided Dec 2026), so it stays null. Never set `reviewed_by` yourself, and never word anything to imply professional review.
- **Schema:** `src/evidence/schema.ts` (zod) defines an entry; the header of `data/additives.yaml` restates the rules. `src/evidence/index.ts` exposes `lookup()` over a build-time index (number, E-number, name and alias, normalised for case, spaces, brackets and class prefixes like "colour (102)"). YAML is parsed at build time by `scripts/yaml-plugin.ts`, so no YAML parser ships in the extension.
- **Citation strength:** every entry needs at least one citation. Level N ≥ 1 needs at least one citation of matching or stronger type: 3 → `trial`; 2 → `cohort`, `review` or `meta-analysis` (or a trial); 1 → `animal` or `in-vitro` (or anything stronger). Level 0 may rest on `regulatory` citations alone. Citations need a DOI (bare, `10.x/...`) or an https URL; never invent a DOI.
- INS numbers, names and aliases must be unique after normalisation, so each label spelling resolves to exactly one entry. Summaries are 80 words or fewer.
- Validate with `pnpm validate:data` (`scripts/validate-data.ts`, run by Node's built-in type stripping), which runs in CI. `nova-markers.yaml` is checked by `src/score/nova-markers-schema.ts`. `fresh-categories.yaml` is checked by `src/score/fresh-categories-schema.ts`. `presets.yaml` (watch-list presets) is checked by `src/score/presets-schema.ts`. `fortificants.yaml` and `preambles.yaml` (label text that is not an ingredient) are checked by `src/parse/label-text-schema.ts`. Other files in `data/` without a registered schema get generic checks: valid YAML, any `citations` match the citation schema, any `url` is https. Register a schema in the `SCHEMAS` map in that script when one exists.

## Fixtures and retailer content

This repo is public. Don't commit full saved retailer pages, product images or marketing copy. Fixtures are **minimised excerpts**: the JSON-LD block and the embedded-data fragment needed for a test, plus the expected `ExtractedProduct`. Keep raw "Webpage, complete" saves outside git (or in the private repo).

## Commands

```sh
pnpm install                    # also runs `wxt prepare` (generates .wxt/ types)
pnpm dev                        # Chrome, with hot reload
pnpm dev:firefox                # Firefox, with hot reload
pnpm build                      # .output/chrome-mv3 and .output/firefox-mv3
pnpm zip                        # store-ready zips for both browsers in .output/, plus the AMO sources zip
pnpm zip:chrome / zip:firefox   # one browser; zip:firefox also writes foodish-extension-<version>-sources.zip
pnpm test                       # Vitest (tests/**/*.test.ts(x), src/**/*.test.ts(x))
pnpm typecheck                  # wxt prepare && tsc --noEmit
pnpm typecheck:contract         # src/contract alone, without DOM: WebWorker lib, then @cloudflare/workers-types
pnpm lint                       # Biome check (lint + format + import order)
pnpm format                     # Biome check --write
pnpm validate:data              # schema-check data/*.yaml and extract-rules.json
pnpm build:icons                # regenerate public/icon/*.png from assets/icon.svg (PNGs are committed)
pnpm e2e                        # build Chrome, then Playwright end-to-end tests (tests/e2e)
pnpm store:screenshots          # build Chrome, then regenerate store/ screenshots and promo tile
```

`pnpm typecheck && pnpm lint && pnpm test` must pass before a PR. CI (`.github/workflows/ci.yml`) runs typecheck, typecheck:contract, lint, test, validate:data and build for both browsers on every PR and push to `main`, plus a separate `e2e` job.

**End-to-end tests** (`pnpm e2e`, `tests/e2e/`): Playwright launches Chromium (new headless mode, `channel: 'chromium'`) with a fresh profile and the unpacked `.output/chrome-mv3`. Route handlers in `tests/e2e/fixtures.ts` serve synthetic pages from `tests/e2e/pages/` on the real retailer hostnames (so content scripts inject as on the live site), a synthetic manifest and snapshot for `data.foodish.fyi`, and 204s for `api.foodish.fyi`. Everything else is aborted, and `--host-resolver-rules` makes every hostname unresolvable, so the tests never reach the network. Content scripts set `data-foodish="ready"` on `<html>` when they run. First run locally: `pnpm exec playwright install chromium`. Reports land in `playwright-report/` (uploaded as a CI artifact on failure). `tests/e2e/a11y.spec.ts` runs axe-core on the panel, badges, popup and onboarding in light and dark and fails on serious or critical violations; see `docs/accessibility.md`, and add new UI surfaces to both. The live-site canary is separate and runs on a private runner. `pnpm store:screenshots` reuses the same fixtures with its own unbranded pages (`store/screenshots/`) to produce the committed store artwork; it is not part of `pnpm e2e`.

**Releases:** to release, bump the version in `package.json`, add a `## <version>` section to `CHANGELOG.md`, and push (merge) to `main`. When CI passes on that push, `.github/workflows/auto-release.yml` tags the tested commit `v<version>` (only if that tag doesn't exist yet, so ordinary merges do nothing) and calls `.github/workflows/release.yml`, which builds the Chrome, Firefox and sources zips and attaches them to a GitHub Release whose notes are that CHANGELOG section ("Bug fixes and improvements." if it's missing). Pushing a tag by hand still runs `release.yml`. The private web repo picks up new GitHub Releases and submits them to the stores; `docs/release-checklist.md` covers the first, manual submission, with the copy in `docs/store-listing.md`. `SOURCE_README.md` (in the sources zip) gives AMO reviewers the exact build steps. Keep it accurate when the Node or pnpm version changes.

Update this section and README.md if the scripts change.

## Working agreements

- Australian English in all copy and docs (colour, flavour, analyse, kilojoules). Energy is in kJ.
- One issue per PR, on a branch named `<issue>-<slug>` (e.g. `12-ingredient-parser`). Reference the issue with `Closes #N`.
- Tests come with the change. Parser and scoring code need table-driven unit tests drawn from real ingredient lists.
- PRs that change **only** `data/extract-rules.json` may auto-merge if the canary passes. Every other change needs Andrew's review: code goes through store review, so a bad fix costs days.
- Don't add dependencies casually. Each one is shipped code that store reviewers read.
- Retailer DOM and data paths change without notice. Put selectors and paths in `extract-rules.json`, never hard-code them in TypeScript.
- When something in the spec looks wrong, say so in the issue rather than silently diverging.
