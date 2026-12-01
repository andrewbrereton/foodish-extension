# Building Foodish from source (for add-on reviewers)

This archive is the complete source of the Foodish extension, as produced by `wxt zip -b firefox` (WXT's sources zip). The Firefox package is built with [WXT](https://wxt.dev) (Vite + Rolldown). The output JavaScript is bundled and minified, so this archive and the steps below let you rebuild it and compare.

Source repository: <https://github.com/andrewbrereton/foodish-extension> (GPL-3.0-only). Each release is tagged `v<version>`, e.g. `v1.0.0`.

## Requirements

- **Node.js 24** (the release build uses Node 24 LTS; checked with v24.23.0). Rebuilding the 1.0.0 sources on macOS (arm64) and Linux (Docker image `node:24.23.0`) gave files identical to the submitted package.
- **pnpm 10.11.1**, the exact version pinned in `package.json` (`packageManager`). Node 24 bundles Corepack: run `corepack enable` and it uses that version automatically; otherwise `npm install -g pnpm@10.11.1`.
- Network access to the npm registry, for `pnpm install`. The build itself makes no network calls.

## Steps

From the directory this archive was extracted into:

```sh
node --version                      # v24.x
pnpm --version                      # 10.11.1
pnpm install --frozen-lockfile      # exact dependency versions from pnpm-lock.yaml
pnpm zip:firefox                    # = wxt zip -b firefox
```

`pnpm install` runs `wxt prepare` (postinstall), which only generates TypeScript types in `.wxt/`.

## Output

- `.output/firefox-mv3/`: the unpacked extension. Its files should be byte-for-byte identical to the contents of the submitted `foodish-extension-<version>-firefox.zip`.
- `.output/foodish-extension-<version>-firefox.zip`: the package itself.
- `.output/foodish-extension-<version>-sources.zip`: this archive again.

To compare with the submitted package:

```sh
mkdir submitted && unzip -q foodish-extension-1.0.0-firefox.zip -d submitted
diff -r submitted .output/firefox-mv3 && echo identical
```

(Compare the extracted files rather than the zip files: zip archives record file timestamps.)

## What is in the package

- `entrypoints/`: the background service worker, the two content scripts (coles.com.au and woolworths.com.au only), the popup and the welcome/consent page.
- `src/`: all logic (page reading, ingredient parsing, scoring, local dataset sync, contributions).
- `data/`: the evidence and rules files. YAML is converted to JSON at build time by `scripts/yaml-plugin.ts`, so no YAML parser ships.
- `wxt.config.ts`: the manifest, including `data_collection_permissions`.

No remote code. The extension downloads only JSON data from `https://data.foodish.fyi` (a product dataset and page-reading rules made of selectors and data paths), checks it against SHA-256 checksums and validates it with zod. Nothing downloaded is executed, and there is no `eval` or `new Function`. Privacy policy: <https://foodish.fyi/privacy/>. Contact: privacy@foodish.fyi.
