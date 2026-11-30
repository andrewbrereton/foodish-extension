// Schema for data/nova-markers.yaml (field reference in that file's header).
// Validate with `pnpm validate:data`. Keep imports relative with .ts extensions:
// Node runs this directly (type stripping) in scripts/validate-data.ts.

import { z } from 'zod';
import { INS_PATTERN } from '../evidence/schema.ts';

const nonEmpty = z.string().trim().min(1, 'must not be empty');
const lowerTerm = nonEmpty.refine((t) => t === t.toLowerCase(), 'terms are lower case');

const SourceSchema = z
  .object({
    citation: nonEmpty,
    doi: z
      .string()
      .regex(/^10\.\d{4,9}\/\S+$/, 'expected a bare DOI')
      .optional(),
    url: z.url({ protocol: /^https$/, error: 'expected an https:// URL' }).optional(),
  })
  .strict()
  .refine((s) => s.doi !== undefined || s.url !== undefined, 'a source needs a doi or a url');

const common = {
  id: z.string().regex(/^[a-z0-9_]+$/, 'expected a snake_case id'),
  label: nonEmpty,
  basis: z.enum(['nova_listed', 'extension']),
  terms: z.array(lowerTerm).min(1),
  sources: z.array(nonEmpty),
  status: z.literal('proposed').optional(),
  note: nonEmpty.optional(),
};

const marker = (group: 2 | 3 | 4) =>
  z
    .object({
      ...common,
      nova_group: z.literal(group),
      kind: z.enum(['additive_class', 'ingredient']),
      sources: z.array(nonEmpty).min(1, 'at least one source'),
      ins: z.array(z.string().regex(INS_PATTERN, 'expected an INS number')).optional(),
    })
    .strict()
    .refine((m) => m.basis === 'extension' || m.status === undefined, {
      message: 'only basis: extension markers can be proposed',
      path: ['status'],
    });

const NotMarkerSchema = z.object({ ...common, basis: common.basis.optional() }).strict();

export const NovaMarkersFileSchema = z
  .object({
    version: z.number().int().min(1),
    status: z.enum(['draft', 'reviewed']),
    updated: z.iso.date(),
    reviewed_by: nonEmpty.nullable(),
    sources: z.record(z.string(), SourceSchema),
    nova4_additive_classes: z.array(marker(4)),
    nova4_ingredients: z.array(marker(4)),
    nova2_culinary_ingredients: z.array(marker(2)),
    nova3_hints: z.array(marker(3)),
    not_markers: z.array(NotMarkerSchema),
  })
  .strict()
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    for (const section of [
      'nova4_additive_classes',
      'nova4_ingredients',
      'nova2_culinary_ingredients',
      'nova3_hints',
      'not_markers',
    ] as const) {
      file[section].forEach((m, i) => {
        if (seen.has(m.id))
          ctx.addIssue({
            code: 'custom',
            message: `duplicate id "${m.id}"`,
            path: [section, i, 'id'],
          });
        seen.add(m.id);
        m.sources.forEach((s, j) => {
          if (!(s in file.sources))
            ctx.addIssue({
              code: 'custom',
              message: `unknown source "${s}"`,
              path: [section, i, 'sources', j],
            });
        });
      });
    }
  });
