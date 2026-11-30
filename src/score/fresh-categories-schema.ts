// Schema for data/fresh-categories.yaml (field reference in that file's header).
// Validate with `pnpm validate:data`. Keep imports relative with .ts extensions:
// Node runs this directly (type stripping) in scripts/validate-data.ts.

import { z } from 'zod';

const nonEmpty = z.string().trim().min(1, 'must not be empty');

const FreshPathSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9_]+$/, 'expected a snake_case id'),
    retailer: z.enum(['coles', 'woolworths', 'any']),
    path: z.array(nonEmpty).min(1, 'at least one segment'),
    note: nonEmpty.optional(),
  })
  .strict();

export const FreshCategoriesFileSchema = z
  .object({
    version: z.number().int().min(1),
    updated: z.iso.date(),
    reviewed_by: nonEmpty.nullable(),
    paths: z.array(FreshPathSchema).min(1),
    exclude_terms: z.array(nonEmpty.refine((t) => t === t.toLowerCase(), 'terms are lower case')),
  })
  .strict()
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    file.paths.forEach((p, i) => {
      if (seen.has(p.id))
        ctx.addIssue({
          code: 'custom',
          message: `duplicate id "${p.id}"`,
          path: ['paths', i, 'id'],
        });
      seen.add(p.id);
    });
  });

export type FreshCategoriesFile = z.infer<typeof FreshCategoriesFileSchema>;
