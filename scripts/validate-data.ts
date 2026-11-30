// pnpm validate:data: schema-check everything in data/.
//
// - data/additives.yaml        AdditivesFileSchema (src/evidence/schema.ts), incl. cross-entry rules
// - data/nova-markers.yaml     NovaMarkersFileSchema (src/score/nova-markers-schema.ts)
// - data/fresh-categories.yaml FreshCategoriesFileSchema (src/score/fresh-categories-schema.ts)
// - data/presets.yaml          PresetsFileSchema (src/score/presets-schema.ts)
// - data/fortificants.yaml     FortificantsFileSchema (src/parse/label-text-schema.ts)
// - data/preambles.yaml        PreamblesFileSchema (src/parse/label-text-schema.ts)
// - data/*.yaml (others)       generic checks until a schema is registered below:
//                              valid YAML, top-level mapping, any `citations` match
//                              CitationSchema, any `url` is https
// - data/extract-rules.json    ExtractRules (src/extract/rules-schema.ts)
//
// Runs on Node's built-in TypeScript type stripping (Node >= 22.18 / 24), so keep
// imports relative with explicit .ts extensions. Exits 1 on any error.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMap, isScalar, isSeq, LineCounter, parseDocument } from 'yaml';
import type { z } from 'zod';
import { AdditivesFileSchema, CitationSchema } from '../src/evidence/schema.ts';
import { ExtractRules } from '../src/extract/rules-schema.ts';
import { FortificantsFileSchema, PreamblesFileSchema } from '../src/parse/label-text-schema.ts';
import { FreshCategoriesFileSchema } from '../src/score/fresh-categories-schema.ts';
import { NovaMarkersFileSchema } from '../src/score/nova-markers-schema.ts';
import { PresetsFileSchema } from '../src/score/presets-schema.ts';

type Path = PropertyKey[];

/** Files with a dedicated schema. */
const SCHEMAS: Record<string, z.ZodType> = {
  'additives.yaml': AdditivesFileSchema,
  'nova-markers.yaml': NovaMarkersFileSchema,
  'fresh-categories.yaml': FreshCategoriesFileSchema,
  'presets.yaml': PresetsFileSchema,
  'fortificants.yaml': FortificantsFileSchema,
  'preambles.yaml': PreamblesFileSchema,
};

const root = fileURLToPath(new URL('..', import.meta.url));
const dataDir = join(root, 'data');
const errors: string[] = [];
let checked = 0;

function formatPath(path: Path, data: unknown): string {
  let out = '';
  let node: unknown = data;
  for (const key of path) {
    if (typeof key === 'number') {
      out += `[${key}]`;
      node = Array.isArray(node) ? node[key] : undefined;
      const ins = (node as { ins?: unknown } | undefined)?.ins;
      if (out.split('[').length === 2 && typeof ins === 'string') out += ` (INS ${ins})`;
    } else {
      out += `${out ? '.' : ''}${String(key)}`;
      node =
        node && typeof node === 'object'
          ? (node as Record<string, unknown>)[key as string]
          : undefined;
    }
  }
  return out || '(root)';
}

function report(file: string, where: string, message: string, line?: number): void {
  errors.push(`${file}${line ? `:${line}` : ''}  ${where}: ${message}`);
}

function lineOf(
  doc: ReturnType<typeof parseDocument>,
  lc: LineCounter,
  path: Path,
): number | undefined {
  for (let n = path.length; n >= 0; n--) {
    const node = doc.getIn(path.slice(0, n), true);
    if (node && (isMap(node) || isSeq(node) || isScalar(node)) && node.range) {
      return lc.linePos(node.range[0]).line;
    }
  }
  return undefined;
}

/** Generic checks for data files that don't have a schema yet. */
function genericChecks(
  value: unknown,
  path: Path,
  issue: (path: Path, message: string) => void,
): void {
  if (Array.isArray(value)) {
    value.forEach((v, i) => {
      genericChecks(v, [...path, i], issue);
    });
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, v] of Object.entries(value)) {
    const p = [...path, key];
    if (key === 'citations') {
      if (!Array.isArray(v)) issue(p, 'expected a list of citations');
      else
        v.forEach((c, i) => {
          const result = CitationSchema.safeParse(c);
          if (!result.success)
            for (const e of result.error.issues) issue([...p, i, ...e.path], e.message);
        });
    } else if (key === 'url' && (typeof v !== 'string' || !/^https:\/\/\S+$/.test(v))) {
      issue(p, 'expected an https:// URL');
    } else {
      genericChecks(v, p, issue);
    }
  }
}

function checkYaml(name: string): void {
  const file = relative(root, join(dataDir, name));
  const lc = new LineCounter();
  const doc = parseDocument(readFileSync(join(dataDir, name), 'utf8'), { lineCounter: lc });
  checked++;
  if (doc.errors.length > 0) {
    for (const e of doc.errors)
      report(file, 'YAML', e.message.split('\n')[0] ?? e.message, e.linePos?.[0]?.line);
    return;
  }
  const data: unknown = doc.toJS();
  const issue = (path: Path, message: string) =>
    report(file, formatPath(path, data), message, lineOf(doc, lc, path));

  const schema = SCHEMAS[name];
  if (schema) {
    const result = schema.safeParse(data);
    if (!result.success) for (const e of result.error.issues) issue(e.path, e.message);
    return;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    issue([], 'expected a top-level mapping');
    return;
  }
  console.log(`validate:data: ${file} has no schema yet; ran generic checks only.`);
  genericChecks(data, [], issue);
}

function checkExtractRules(): void {
  const path = join(dataDir, 'extract-rules.json');
  const file = relative(root, path);
  checked++;
  if (!existsSync(path)) {
    report(file, '(file)', 'missing');
    return;
  }
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    report(file, 'JSON', (e as Error).message);
    return;
  }
  const result = ExtractRules.safeParse(data);
  if (!result.success) {
    for (const e of result.error.issues) report(file, formatPath(e.path, data), e.message);
  }
}

if (!existsSync(join(dataDir, 'additives.yaml'))) {
  report('data/additives.yaml', '(file)', 'missing');
}
for (const name of readdirSync(dataDir).sort()) {
  if (/\.ya?ml$/.test(name)) checkYaml(name);
}
checkExtractRules();

if (errors.length > 0) {
  console.error(`validate:data: ${errors.length} error(s)\n`);
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}
console.log(`validate:data: ${checked} file(s) OK.`);
