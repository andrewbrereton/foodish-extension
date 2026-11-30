// pnpm validate:data: schema-check data/.
//
// - data/extract-rules.json    ExtractRules (src/extract/rules-schema.ts)
//
// Minimal version from #7; #4 extends it to the YAML files.
// Runs on Node's built-in TypeScript type stripping (Node >= 22.18 / 24), so keep
// imports relative with explicit .ts extensions. Exits 1 on any error.

import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ExtractRules } from '../src/extract/rules-schema.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const dataDir = join(root, 'data');
const errors: string[] = [];
let checked = 0;

function checkExtractRules(): void {
  const path = join(dataDir, 'extract-rules.json');
  const file = relative(root, path);
  checked++;
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    errors.push(`${file}  JSON: ${(e as Error).message}`);
    return;
  }
  const result = ExtractRules.safeParse(data);
  if (!result.success) {
    for (const e of result.error.issues) {
      errors.push(`${file}  ${e.path.map(String).join('.') || '(root)'}: ${e.message}`);
    }
  }
}

checkExtractRules();

if (errors.length > 0) {
  console.error(`validate:data: ${errors.length} error(s)\n`);
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}
console.log(`validate:data: ${checked} file(s) OK.`);
