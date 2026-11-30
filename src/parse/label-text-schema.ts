// Schemas for data/fortificants.yaml and data/preambles.yaml (field references in
// those files' headers). Validate with `pnpm validate:data`. Keep imports relative
// with .ts extensions: Node runs this directly (type stripping) in
// scripts/validate-data.ts.

import { z } from 'zod';
import { normaliseName } from '../evidence/normalise.ts';

const nonEmpty = z.string().trim().min(1, 'must not be empty');
/** A term already in normalised form: lower case, single spaces, letters and digits only. */
const term = nonEmpty.refine(
  (t) => t === normaliseName(t),
  'terms are lower case, with letters, digits and single spaces only',
);
const header = {
  version: z.number().int().min(1),
  updated: z.iso.date(),
  reviewed_by: nonEmpty.nullable(),
};

const FortificantSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9_]+$/, 'expected a snake_case id'),
    label: nonEmpty,
    terms: z.array(term),
    group_terms: z.array(term).optional(),
    note: nonEmpty.optional(),
  })
  .strict()
  .refine((f) => f.terms.length + (f.group_terms?.length ?? 0) > 0, 'at least one term');

export const FortificantsFileSchema = z
  .object({
    ...header,
    group_names: z.array(term).min(1),
    fortificants: z.array(FortificantSchema).min(1),
  })
  .strict()
  .superRefine((file, ctx) => {
    const ids = new Set<string>();
    const terms = new Set<string>();
    file.fortificants.forEach((f, i) => {
      if (ids.has(f.id))
        ctx.addIssue({
          code: 'custom',
          message: `duplicate id "${f.id}"`,
          path: ['fortificants', i, 'id'],
        });
      ids.add(f.id);
      for (const key of ['terms', 'group_terms'] as const) {
        (f[key] ?? []).forEach((t, j) => {
          if (terms.has(t))
            ctx.addIssue({
              code: 'custom',
              message: `duplicate term "${t}"`,
              path: ['fortificants', i, key, j],
            });
          terms.add(t);
        });
      }
    });
  });

export type FortificantsFile = z.infer<typeof FortificantsFileSchema>;

export const PreamblesFileSchema = z
  .object({
    ...header,
    prefixes: z.array(term).min(1),
  })
  .strict();

export type PreamblesFile = z.infer<typeof PreamblesFileSchema>;
