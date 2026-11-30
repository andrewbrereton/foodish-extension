// Schema for data/presets.yaml (field reference in that file's header).
// Validate with `pnpm validate:data`. Keep imports relative with .ts extensions:
// Node runs this directly (type stripping) in scripts/validate-data.ts.

import { z } from 'zod';
import { FUNCTIONAL_CLASSES, INS_PATTERN } from '../evidence/schema.ts';

const nonEmpty = z.string().trim().min(1, 'must not be empty');

export const PresetSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'expected a kebab-case id'),
    name: nonEmpty,
    description: nonEmpty,
    codes: z
      .array(z.string().regex(INS_PATTERN, 'expected an INS number like "110" or "472e"'))
      .optional(),
    class: z.enum(FUNCTIONAL_CLASSES).optional(),
  })
  .strict()
  .superRefine((preset, ctx) => {
    if (!preset.codes?.length && !preset.class) {
      ctx.addIssue({ code: 'custom', message: 'a preset needs codes, a class, or both' });
    }
    const seen = new Set<string>();
    preset.codes?.forEach((code, i) => {
      if (seen.has(code))
        ctx.addIssue({ code: 'custom', message: `duplicate code "${code}"`, path: ['codes', i] });
      seen.add(code);
    });
  });

export const PresetsFileSchema = z
  .object({ presets: z.array(PresetSchema).min(1) })
  .strict()
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    file.presets.forEach((p, i) => {
      if (seen.has(p.id))
        ctx.addIssue({
          code: 'custom',
          message: `duplicate id "${p.id}"`,
          path: ['presets', i, 'id'],
        });
      seen.add(p.id);
    });
  });

export type Preset = z.infer<typeof PresetSchema>;
export type PresetsFile = z.infer<typeof PresetsFileSchema>;
