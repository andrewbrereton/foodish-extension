import { defineConfig } from '@playwright/test';

/** Store screenshots (`pnpm store:screenshots`); see capture.spec.ts. Not part of `pnpm e2e`. */
export default defineConfig({
  testDir: '.',
  testMatch: 'capture.spec.ts',
  timeout: 60_000,
  workers: 1,
  reporter: [['list']],
});
