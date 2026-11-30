import { readFile } from 'node:fs/promises';
import type { Plugin } from 'vitest/config';
import { parse } from 'yaml';

/**
 * Lets source files `import data from '@/data/additives.yaml'`. The YAML is parsed
 * at build time and shipped as plain JSON, so the `yaml` parser never reaches the
 * extension bundle. Used by wxt.config.ts and vitest.config.ts.
 */
export function yamlPlugin(): Plugin {
  return {
    name: 'foodish:yaml',
    enforce: 'pre',
    async load(id) {
      const file = id.split('?')[0] ?? id;
      if (!/\.ya?ml$/.test(file)) return null;
      this.addWatchFile(file);
      const data = parse(await readFile(file, 'utf8'));
      return { code: `export default ${JSON.stringify(data)};`, map: null };
    },
  };
}
