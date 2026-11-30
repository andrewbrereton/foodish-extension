import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';
import { yamlPlugin } from './scripts/yaml-plugin';

export default defineConfig({
  plugins: [WxtVitest(), yamlPlugin()],
  test: {
    include: ['tests/**/*.test.{ts,tsx}', 'src/**/*.test.{ts,tsx}'],
  },
});
