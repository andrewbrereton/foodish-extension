// Schema for data/additives.yaml: one entry per additive (INS number).
// Rules are documented in the file header of data/additives.yaml and in AGENTS.md
// ("Evidence data rules"). Validate with `pnpm validate:data`.
//
// Keep this file free of path aliases: Node runs it directly (type stripping) in
// scripts/validate-data.ts.

import { z } from 'zod';
import { entryKeys, lookupKey } from './normalise.ts';

/**
 * Functional classes, in FSANZ wording and Australian spelling (Food Standards Code
 * Schedule 14, plus the class names labels commonly use: food acid, mineral salt,
 * vegetable gum).
 */
export const FUNCTIONAL_CLASSES = [
  'acidity regulator',
  'alkali',
  'anticaking agent',
  'antioxidant',
  'bleaching agent',
  'bulking agent',
  'colour',
  'colour fixative',
  'emulsifier',
  'emulsifying salt',
  'enzyme',
  'firming agent',
  'flavour enhancer',
  'flour treatment agent',
  'foaming agent',
  'food acid',
  'gelling agent',
  'glazing agent',
  'humectant',
  'intense sweetener',
  'mineral salt',
  'packaging gas',
  'preservative',
  'propellant',
  'raising agent',
  'sequestrant',
  'stabiliser',
  'sweetener',
  'thickener',
  'vegetable gum',
] as const;

export const REGULATORY_STATUSES = [
  'permitted',
  'restricted',
  'not_permitted',
  'under_review',
  'unknown',
] as const;

export const IARC_GROUPS = ['1', '2A', '2B', '3'] as const;

export const CITATION_TYPES = [
  'trial',
  'cohort',
  'review',
  'meta-analysis',
  'regulatory',
  'animal',
  'in-vitro',
] as const;

export type CitationType = (typeof CITATION_TYPES)[number];

/**
 * How strong a citation type is, on the evidence-level scale. An entry at level N
 * (N ≥ 1) must cite at least one source of strength ≥ N:
 * 3 needs a trial; 2 a cohort, review or meta-analysis (or a trial);
 * 1 an animal or in-vitro study (or anything stronger). Regulatory documents
 * support regulatory badges, not the evidence level.
 */
export const CITATION_STRENGTH: Record<CitationType, number> = {
  trial: 3,
  cohort: 2,
  review: 2,
  'meta-analysis': 2,
  animal: 1,
  'in-vitro': 1,
  regulatory: 0,
};

const LEVEL_NEEDS: Record<number, string> = {
  1: 'an animal or in-vitro study',
  2: 'a cohort, review or meta-analysis',
  3: 'a trial',
};

export const SUMMARY_MAX_WORDS = 80;

/** "471", "322(i)", "150d", "472e", "160a(ii)", "1422". */
export const INS_PATTERN = /^\d{3,4}[a-z]?(\((i{1,3}|iv|vi{0,3}|ix|x)\))?$/;

const isoDate = z.iso.date({ error: 'expected a date as YYYY-MM-DD' });
const httpsUrl = z.url({ protocol: /^https$/, error: 'expected an https:// URL' });
const nonEmpty = z.string().trim().min(1, 'must not be empty');

export const RegulatoryStatusSchema = z
  .object({
    status: z.enum(REGULATORY_STATUSES),
    note: nonEmpty.optional(),
    date: isoDate.optional(),
    url: httpsUrl.optional(),
  })
  .strict()
  .refine((r) => r.status === 'unknown' || r.url !== undefined, {
    message: 'a url to the regulator’s document is required unless status is unknown',
    path: ['url'],
  });

export const IarcSchema = z
  .object({
    group: z.enum(IARC_GROUPS),
    note: nonEmpty,
    url: httpsUrl,
  })
  .strict();

export const CitationSchema = z
  .object({
    title: nonEmpty,
    authors: nonEmpty.optional(),
    year: z.number().int().min(1900).max(2100),
    journal: nonEmpty.optional(),
    doi: z
      .string()
      .regex(/^10\.\d{4,9}\/\S+$/, 'expected a bare DOI like 10.1053/j.gastro.2021.11.006')
      .optional(),
    url: httpsUrl.optional(),
    type: z.enum(CITATION_TYPES),
  })
  .strict()
  .refine((c) => c.doi !== undefined || c.url !== undefined, {
    message: 'a citation needs a doi or a url',
    path: ['doi'],
  });

export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export const AdditiveEntrySchema = z
  .object({
    ins: z.string().regex(INS_PATTERN, 'expected an INS number like "471", "322(i)" or "150d"'),
    names: z.array(nonEmpty).min(1, 'at least one name (primary first)'),
    aliases: z.array(nonEmpty).default([]),
    class: z.array(z.enum(FUNCTIONAL_CLASSES)).min(1, 'at least one functional class'),
    source: nonEmpty,
    function: nonEmpty,
    regulatory: z
      .object({
        fsanz: RegulatoryStatusSchema,
        efsa: RegulatoryStatusSchema,
        fda: RegulatoryStatusSchema,
      })
      .strict(),
    iarc: IarcSchema.optional(),
    evidence_level: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
    summary: nonEmpty.refine((s) => countWords(s) <= SUMMARY_MAX_WORDS, {
      message: `summary must be ${SUMMARY_MAX_WORDS} words or fewer`,
    }),
    citations: z.array(CitationSchema).min(1, 'at least one citation'),
    reviewed_by: nonEmpty.nullable(),
    reviewed_at: isoDate.nullable(),
    updated_at: isoDate,
  })
  .strict()
  .superRefine((entry, ctx) => {
    const level = entry.evidence_level;
    if (level >= 1 && !entry.citations.some((c) => CITATION_STRENGTH[c.type] >= level)) {
      const needs = LEVEL_NEEDS[level];
      ctx.addIssue({
        code: 'custom',
        message: `evidence_level ${level} needs at least one citation of ${needs} or stronger`,
        path: ['citations'],
      });
    }
    if (entry.reviewed_at !== null && entry.reviewed_by === null) {
      ctx.addIssue({
        code: 'custom',
        message: 'reviewed_at is set but reviewed_by is null',
        path: ['reviewed_at'],
      });
    }
  });

export const AdditivesFileSchema = z
  .object({
    additives: z.array(AdditiveEntrySchema),
  })
  .strict()
  .superRefine((file, ctx) => {
    for (const issue of crossEntryIssues(file.additives))
      ctx.addIssue({ code: 'custom', ...issue });
  });

export type AdditiveEntry = z.infer<typeof AdditiveEntrySchema>;
export type AdditivesFile = z.infer<typeof AdditivesFileSchema>;
export type Citation = z.infer<typeof CitationSchema>;

/**
 * Checks across entries: INS numbers are unique, and no name or alias (after
 * normalisation) points at two different entries.
 */
export function crossEntryIssues(
  entries: readonly Pick<AdditiveEntry, 'ins' | 'names' | 'aliases'>[],
): { message: string; path: (string | number)[] }[] {
  const issues: { message: string; path: (string | number)[] }[] = [];
  const owners = new Map<string, number>();

  entries.forEach((entry, i) => {
    const fields = [
      ['ins', [entry.ins]],
      ['names', entry.names],
      ['aliases', entry.aliases],
    ] as const;
    for (const [field, values] of fields) {
      values.forEach((value, j) => {
        const owner = owners.get(lookupKey(value));
        if (owner === undefined || owner === i) return;
        const other = entries[owner];
        const duplicateIns = field === 'ins' && other && lookupKey(other.ins) === lookupKey(value);
        issues.push({
          message: duplicateIns
            ? `duplicate ins "${value}" (also additives[${owner}])`
            : `"${value}" also identifies additives[${owner}] (INS ${other?.ins}); INS numbers, names and aliases must be unique after normalisation`,
          path: field === 'ins' ? ['additives', i, 'ins'] : ['additives', i, field, j],
        });
      });
    }
    for (const key of entryKeys(entry)) if (!owners.has(key)) owners.set(key, i);
  });
  return issues;
}
