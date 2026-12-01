import { defineConfig } from 'wxt';
import { yamlPlugin } from './scripts/yaml-plugin';

// Host permissions stay minimal (AGENTS.md non-negotiable 8): the two retailers,
// plus Foodish's own API and R2 data domains. Nothing else. All HTTPS-only.
const HOST_PERMISSIONS = [
  'https://*.coles.com.au/*',
  'https://*.woolworths.com.au/*',
  'https://api.foodish.fyi/*',
  'https://data.foodish.fyi/*',
];

export default defineConfig({
  manifestVersion: 3,
  vite: () => ({ plugins: [yamlPlugin()] }),
  // `pnpm zip:firefox` also writes foodish-extension-<version>-sources.zip for AMO review.
  // SOURCE_README.md (included) gives the exact build steps. Store artwork isn't needed to build.
  zip: {
    excludeSources: ['store/**', 'playwright-report/**', 'test-results/**'],
  },
  manifest: ({ browser }) => ({
    name: 'Foodish',
    description:
      "What's actually in it: processing level and additive evidence for Coles and Woolworths online.",
    // alarms: the hourly extraction-failure flush (#14). storage: storage.session holds the
    // failure counts between flushes so a service-worker restart doesn't lose them.
    permissions: ['alarms', 'storage'],
    host_permissions: HOST_PERMISSIONS,
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: 'foodish@foodish.fyi',
              // Built-in data consent needs Firefox 140+; older versions would need a
              // custom consent flow (docs/store-listing.md).
              strict_min_version: '140.0',
              data_collection_permissions: {
                // Contributions: product facts read from the page (on by default, #18).
                required: ['websiteContent'],
                // Failure counts. Mozilla: this category cannot be required, and the
                // extension must work fully if the user declines it (src/telemetry/consent.ts).
                optional: ['technicalAndInteraction'],
              },
            },
          },
        }
      : {}),
  }),
});
