# Release checklist: submitting to the Chrome Web Store and AMO

For Andrew, by hand: the first submission of each store listing. Later releases are automatic: bump `package.json`, add a `CHANGELOG.md` section and push to `main`; `auto-release.yml` tags the commit and builds the GitHub Release, and the web repo submits it to both stores. Section 1 below describes tagging by hand, which still works. All copy to paste is in [store-listing.md](store-listing.md). Paths are relative to the repository root. In your main clone that is `~/Code/foodish/foodish-extension/`.

## 0. Before tagging

- [ ] `package.json` `version` is the version to release (currently `1.0.0`). WXT copies it into both manifests.
- [ ] The privacy policy is live at <https://foodish.fyi/privacy/> and matches `docs/privacy.md`. Remove the "draft, not yet in force" status line from `docs/privacy.md`, and check that the `privacy@foodish.fyi` mailbox receives mail.
- [ ] <https://foodish.fyi> and <https://github.com/andrewbrereton/foodish-extension/issues> load.
- [ ] `data.foodish.fyi/manifest.json` is served, and `api.foodish.fyi` answers. The build has these hosts hard-coded (`src/store/sync.ts`, `src/contribute/sender.ts`, `src/telemetry/failures.ts`). There is no other environment.
- [ ] CI is green on `main`.

## 1. Build the files

Tag the merge commit and push the tag:

```sh
git -C ~/Code/foodish/foodish-extension pull
git -C ~/Code/foodish/foodish-extension tag v1.0.0
git -C ~/Code/foodish/foodish-extension push origin v1.0.0
```

`.github/workflows/release.yml` checks that the tag matches `package.json`, runs typecheck, lint, tests and data validation, and then `pnpm zip`. It attaches these files to the GitHub Release `v1.0.0`:

| File | Goes to |
| --- | --- |
| `foodish-extension-1.0.0-chrome.zip` | Chrome Web Store, package upload |
| `foodish-extension-1.0.0-firefox.zip` | AMO, add-on file upload |
| `foodish-extension-1.0.0-sources.zip` | AMO, source code upload |
| `SHA256SUMS.txt` | Checksums for your records |

Download them:

```sh
mkdir -p ~/Downloads/foodish-1.0.0
gh release download v1.0.0 -R andrewbrereton/foodish-extension -D ~/Downloads/foodish-1.0.0
cd ~/Downloads/foodish-1.0.0 && shasum -a 256 -c SHA256SUMS.txt
```

The upload paths below assume `~/Downloads/foodish-1.0.0/`. To build locally instead, run `pnpm install --frozen-lockfile && pnpm zip` in the main clone. The same three zips land in `~/Code/foodish/foodish-extension/.output/`. Optional check: the unpacked Firefox zip from the release matches a local build, file for file (`unzip -q foodish-extension-1.0.0-firefox.zip -d ff && diff -r ff ~/Code/foodish/foodish-extension/.output/firefox-mv3`).

Store artwork (committed; regenerate with `pnpm store:screenshots` if the UI changes):

- `~/Code/foodish/foodish-extension/store/screenshots/1-product-panel.png`
- `~/Code/foodish/foodish-extension/store/screenshots/2-list-badges.png`
- `~/Code/foodish/foodish-extension/store/screenshots/3-cart-summary.png`
- `~/Code/foodish/foodish-extension/store/screenshots/4-popup.png`
- `~/Code/foodish/foodish-extension/store/screenshots/5-onboarding.png`
- `~/Code/foodish/foodish-extension/store/promo-tile-440x280.png`
- `~/Code/foodish/foodish-extension/public/icon/128.png`

## 2. Chrome Web Store

Developer Dashboard: <https://chrome.google.com/webstore/devconsole>. The developer account (one-off registration fee) must be set up and verified first.

1. **Items → New item** and upload `~/Downloads/foodish-1.0.0/foodish-extension-1.0.0-chrome.zip`. Check that the dashboard reads version 1.0.0 and the four host permissions.
2. **Store listing** tab:
   - Description: store-listing.md § Description.
   - Category: **Shopping**. Language: **English**.
   - Store icon: `public/icon/128.png`.
   - Screenshots, in this order: `store/screenshots/1-product-panel.png` to `5-onboarding.png`.
   - Small promo tile: `store/promo-tile-440x280.png`. Leave the marquee promo tile empty.
   - Official URL: optional. It needs foodish.fyi verified in Google Search Console. Homepage URL: `https://foodish.fyi`. Support URL: `https://github.com/andrewbrereton/foodish-extension/issues`.
   - Mature content: no.
   - The summary comes from the manifest description unless the dashboard shows a separate summary field. If it does, paste store-listing.md § Summary.
3. **Privacy** tab:
   - Single purpose: store-listing.md § Single-purpose statement.
   - Permission justifications: `alarms`, `storage`, then the host permission box, from store-listing.md § Permission justifications.
   - Remote code: **No, I am not using remote code**. Paste the justification from store-listing.md § Remote code if asked.
   - Data usage: tick **Website content** only (see the Web history decision below). Tick all three certifications.
   - Privacy policy URL: `https://foodish.fyi/privacy/`.
4. **Distribution** tab: Free. Visibility **Public**. Regions: see the decision below.
5. **Account** (once): contact email `privacy@foodish.fyi`, verified, and the trader / non-trader declaration (decision below).
6. **Submit for review.** Untick "publish automatically after review" if you want to choose the launch moment.

## 3. Firefox Add-ons (AMO)

Developer Hub: <https://addons.mozilla.org/developers/>.

1. **Submit a New Add-on**, then **On this site** (listed).
2. Platform: **Firefox** (desktop) only. Leave Firefox for Android unticked.
3. Upload `~/Downloads/foodish-1.0.0/foodish-extension-1.0.0-firefox.zip`. The validator should pass with no errors. Warnings about minified code are expected, and the source upload answers them. Check that it reads ID `foodish@foodish.fyi`, version 1.0.0 and the data collection (`websiteContent` required, `technicalAndInteraction` optional).
4. **Source code:** "Yes", then upload `~/Downloads/foodish-1.0.0/foodish-extension-1.0.0-sources.zip`. It contains `SOURCE_README.md` with the build steps.
5. **Describe add-on:**
   - Name: Foodish. Add-on URL slug: `foodish`.
   - Summary: store-listing.md § Summary. Description: store-listing.md § Description.
   - Categories: **Shopping**.
   - Support email: `privacy@foodish.fyi`. Support website: `https://github.com/andrewbrereton/foodish-extension/issues`. Homepage: `https://foodish.fyi`.
   - Licence: **GNU General Public License v3.0**.
   - Privacy policy: tick "This add-on has a privacy policy" and paste the text of `docs/privacy.md` (AMO stores the text), noting <https://foodish.fyi/privacy/> at the top.
   - Notes to reviewer: store-listing.md § AMO-only fields → Notes to reviewer.
   - Release notes: "First public release."
6. **Submit Version**. After that, on the listing's **Images** page, upload the same five screenshots with the captions from store-listing.md § Screenshots and artwork. AMO takes the icon from the package.

## 4. After approval

- [ ] Install from each store into a clean profile. Open a Coles and a Woolworths product page and check that the panel, the welcome page and the popup work.
- [ ] Add the store links to foodish.fyi and README.md.
- [ ] Next release: bump `package.json`, add a `CHANGELOG.md` section and push to `main`. Tagging, the GitHub Release and both store submissions are then automatic.

## Decisions for Andrew

- **Web history / `browsingActivity`:** declare Website content only (recommended), or add Web history to be safe. See store-listing.md § Chrome Web Store: Privacy practices tab.
- **Regions (Chrome):** Australia only, or all regions. The extension only does anything on the two Australian sites. All regions lets travelling Australians install it.
- **Trader status (Chrome, EU):** the extension is free and donation-funded. A non-trader declaration is probably right; this is your call.
- **`privacy@foodish.fyi`:** the mailbox must exist before submission. It is the support email on both stores.
- **Publishing:** publish automatically on approval, or by hand.
