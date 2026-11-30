import { defineConfig } from 'wxt';
import { yamlPlugin } from './scripts/yaml-plugin';

// Host permissions stay minimal (AGENTS.md non-negotiable 7): the two retailers,
// plus Foodish's own API and R2 data domains. Nothing else.
const HOST_PERMISSIONS = [
  '*://*.coles.com.au/*',
  '*://*.woolworths.com.au/*',
  'https://api.foodish.fyi/*',
  'https://data.foodish.fyi/*',
];

export default defineConfig({
  manifestVersion: 3,
  vite: () => ({ plugins: [yamlPlugin()] }),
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
              // Placeholder until the consent and store-listing work in #19
              // declares the real categories.
              data_collection_permissions: {
                required: ['none'],
              },
            },
          },
        }
      : {}),
  }),
});
