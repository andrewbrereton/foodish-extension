import { defineConfig } from '@playwright/test';

/**
 * End-to-end tests with the unpacked Chrome build (.output/chrome-mv3). Run with `pnpm e2e`,
 * which builds first. Every request is answered by route handlers in tests/e2e/fixtures.ts:
 * no live retailer or Foodish traffic.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.spec.ts',
  timeout: 30_000,
  // Each test launches its own browser with a fresh profile, so they can run in parallel.
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    trace: 'retain-on-failure',
  },
});
