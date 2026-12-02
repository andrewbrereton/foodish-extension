/**
 * Wire contract between the extension and the Foodish backend.
 *
 * This module runs in browsers and in Cloudflare Workers: no Node or DOM APIs, zod only.
 *
 * Strictness:
 * - Payloads the server receives (Contribution, Confirmation, FailureReport and the
 *   ExtractedProduct inside a Contribution) are strict: unknown keys are rejected.
 * - Files the client downloads (Manifest, Snapshot, Delta, SnapshotRecord) are parsed
 *   leniently: unknown keys pass through, so a lagging install keeps working when the
 *   server adds fields.
 */
import { z } from 'zod';
import { isValidGtin } from './gtin';
import { CONTRACT_VERSION, MAX_CONTRIBUTION_BYTES } from './version';

// ── Primitives ───────────────────────────────────────────────────────────────

export const RETAILERS = ['coles', 'woolworths'] as const;
export const Retailer = z.enum(RETAILERS);
export type Retailer = z.infer<typeof Retailer>;

/** contractVersion on payloads sent to the server: a version the server knows. */
const OutboundContractVersion = z.int().min(1).max(CONTRACT_VERSION);
/** contractVersion on files the client reads: any version (newer ones are additive). */
const InboundContractVersion = z.int().min(1);

export const Gtin = z
  .string()
  .regex(/^\d{8}$|^\d{12,14}$/, 'GTIN must be 8, 12, 13 or 14 digits')
  .refine(isValidGtin, 'GTIN check digit is wrong');

/** Lowercase hex SHA-256, as produced by contentHash() and used for file checksums. */
export const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/, 'expected lowercase hex SHA-256');

/** Opaque, backend-assigned identifier of one version of a listing's data. */
export const VersionId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** Daily-rotating contributor token, base64url without padding (HMAC-SHA-256 is 43 chars). */
export const ContributorToken = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/);

/** Browser extension version: 1 to 4 dot-separated integers. */
export const ExtVersion = z.string().regex(/^\d{1,9}(\.\d{1,9}){0,3}$/);

/**
 * Version label of extract-rules.json, on payloads sent to the server: the date the rules
 * were published and an optional same-day sequence number (`2026-12-01.3`, as the bundled
 * rules use), or `unknown` when the extension can't tell which rules are in use. At most
 * 32 characters.
 */
export const RulesVersion = z
  .string()
  .max(32)
  .regex(
    /^(?:\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:\.\d{1,3})?|unknown)$/,
    'rulesVersion must be YYYY-MM-DD or YYYY-MM-DD.N, or "unknown"',
  );

/** Version label in files the client reads (lenient, so a new format can't break old installs). */
const InboundRulesVersion = z.string().min(1).max(64);

/**
 * Listing key: `<retailer>:<retailerSku>`, e.g. `coles:1234567`. Parsed generically
 * (any lowercase retailer id) so that old installs tolerate retailers added later.
 */
export const ListingKey = z.string().regex(/^[a-z][a-z0-9-]{0,31}:[^\s:]{1,64}$/);
export type ListingKey = z.infer<typeof ListingKey>;

export function listingKey(retailer: Retailer, retailerSku: string): ListingKey {
  return `${retailer}:${retailerSku}`;
}

const IsoDateTime = z.iso.datetime({ offset: true });
const HttpsUrl = z.url({ protocol: /^https$/ });

const ShortText = z.string().min(1).max(300);
const AllergenText = z.string().min(1).max(100);

// ── Product data (built twice: strict for server input, loose for downloads) ──

type ObjectFactory = typeof z.strictObject | typeof z.looseObject;

function productParts(object: ObjectFactory) {
  const Quantity = object({
    value: z.number().positive().max(1_000_000),
    unit: z.enum(['g', 'kg', 'mL', 'L', 'each']),
  });

  const Nutrient = z.number().nonnegative().max(1_000_000).nullable();

  /** Every value is per the basis (100 g / 100 mL) or per serve. null = not stated. */
  const Nutrients = object({
    energyKj: Nutrient,
    proteinG: Nutrient,
    fatTotalG: Nutrient,
    fatSaturatedG: Nutrient,
    carbohydrateG: Nutrient,
    sugarsG: Nutrient,
    dietaryFibreG: Nutrient.optional(),
    sodiumMg: Nutrient,
  });

  const Nutrition = object({
    basis: z.enum(['100g', '100mL']),
    per100: Nutrients,
    perServe: Nutrients.nullable(),
  });

  const Allergens = object({
    contains: z.array(AllergenText).max(50),
    mayContain: z.array(AllergenText).max(50),
  });

  /** Health Star Rating: 0.5 to 5 in half-star steps. */
  const Hsr = z
    .number()
    .min(0.5)
    .max(5)
    .refine((n) => Number.isInteger(n * 2), 'HSR must be a multiple of 0.5')
    .nullable();

  /** Fields shared by ExtractedProduct and SnapshotRecord (the ones scoring reads). */
  const scoringFields = {
    name: ShortText,
    brand: ShortText.nullable(),
    packSize: Quantity.nullable(),
    servingSize: Quantity.nullable(),
    /** Raw ingredient text as shown. null = absent or not machine-readable. */
    ingredientsRaw: z.string().max(8000).nullable(),
    /** True when the retailer shows ingredients only as an image. */
    ingredientsIsImage: z.boolean(),
    allergens: Allergens,
    nutrition: Nutrition,
    hsr: Hsr,
    categoryPath: z.array(ShortText).max(10).optional(),
  };

  return { Quantity, Nutrients, Nutrition, Allergens, scoringFields };
}

const strict = productParts(z.strictObject);
const loose = productParts(z.looseObject);

export const Quantity = strict.Quantity;
export type Quantity = z.infer<typeof Quantity>;
export const Nutrients = strict.Nutrients;
export type Nutrients = z.infer<typeof Nutrients>;
export const Nutrition = strict.Nutrition;
export type Nutrition = z.infer<typeof Nutrition>;
export const Allergens = strict.Allergens;
export type Allergens = z.infer<typeof Allergens>;

/** What extract/ produces from one product page. */
export const ExtractedProduct = z.strictObject({
  retailer: Retailer,
  retailerSku: z.string().regex(/^[^\s:]{1,64}$/),
  gtin: Gtin.optional(),
  ...strict.scoringFields,
  extractedAt: IsoDateTime,
});
export type ExtractedProduct = z.infer<typeof ExtractedProduct>;

// ── Payloads sent to the server (strict) ─────────────────────────────────────

/** POSTed when a product is new or its contentHash differs from the local snapshot. */
export const Contribution = z.strictObject({
  contractVersion: OutboundContractVersion,
  token: ContributorToken,
  product: ExtractedProduct,
  contentHash: Sha256Hex,
  extVersion: ExtVersion,
  rulesVersion: RulesVersion,
});
export type Contribution = z.infer<typeof Contribution>;

/** POSTed when the page matches (or differs from) a pending version in the snapshot. */
export const Confirmation = z.strictObject({
  contractVersion: OutboundContractVersion,
  token: ContributorToken,
  versionId: VersionId,
  contentHash: Sha256Hex,
  verdict: z.enum(['match', 'differ']),
});
export type Confirmation = z.infer<typeof Confirmation>;

/** Fields whose extraction can fail. A fixed list, so reports never carry free text. */
export const FAILURE_FIELDS = [
  'identity',
  'name',
  'brand',
  'gtin',
  'packSize',
  'servingSize',
  'ingredients',
  'allergens',
  'nutrition',
  'hsr',
  'categoryPath',
  'listTile',
  'cartLine',
] as const;

/** Anonymous, aggregated count of extraction failures. Carries no token. */
export const FailureReport = z.strictObject({
  contractVersion: OutboundContractVersion,
  retailer: Retailer,
  pageType: z.enum(['product', 'list', 'cart']),
  field: z.enum(FAILURE_FIELDS),
  rulesVersion: RulesVersion,
  extVersion: ExtVersion,
  count: z.int().min(1).max(10_000),
});
export type FailureReport = z.infer<typeof FailureReport>;

// ── Files the client downloads (lenient) ─────────────────────────────────────

const SnapshotVersion = z.int().nonnegative();

/**
 * Every `sha256` in the manifest is the SHA-256 of the object's bytes as stored in R2 and
 * served, i.e. of the gzip-compressed bytes for a `.gz` file, not of the JSON inside. R2 must
 * serve `.gz` files with `Content-Type: application/gzip` and no `Content-Encoding`, so the
 * browser hands over the compressed bytes unchanged. See README.md, "Files on R2".
 */
export const Manifest = z.looseObject({
  contractVersion: InboundContractVersion,
  snapshot: z.looseObject({
    version: SnapshotVersion,
    url: HttpsUrl,
    /** SHA-256 of the stored (compressed) bytes. */
    sha256: Sha256Hex,
    /** Size of the stored (compressed) object in bytes. */
    bytes: z.int().nonnegative(),
    records: z.int().nonnegative(),
  }),
  deltas: z.array(
    z.looseObject({
      from: SnapshotVersion,
      to: SnapshotVersion,
      url: HttpsUrl,
      sha256: Sha256Hex,
    }),
  ),
  /** Salt for the contributor token. Rotates daily. */
  dailySalt: z.base64().min(1),
  /** The calendar day (Australia/Brisbane, UTC+10, no DST) that dailySalt belongs to. */
  saltDay: z.iso.date(),
  rules: z.looseObject({
    version: InboundRulesVersion,
    url: HttpsUrl,
    sha256: Sha256Hex,
  }),
  generatedAt: IsoDateTime,
});
export type Manifest = z.infer<typeof Manifest>;

export const SnapshotRecord = z.looseObject({
  key: ListingKey,
  gtin: Gtin.nullable(),
  contentHash: Sha256Hex,
  versionId: VersionId,
  /**
   * confirmed: enough independent contributors agreed. unconfirmed: one source only.
   * pending: a newer version awaits confirmation against the confirmed one.
   */
  status: z.enum(['confirmed', 'unconfirmed', 'pending']),
  confirmedAt: IsoDateTime.nullable(),
  ...loose.scoringFields,
});
export type SnapshotRecord = z.infer<typeof SnapshotRecord>;

/**
 * The full snapshot: one JSON object (not NDJSON). Clients read it as a stream, handing each
 * element of `records` over as it completes, so the other keys may come before or after
 * `records`. See README.md, "Files on R2".
 */
export const Snapshot = z.looseObject({
  contractVersion: InboundContractVersion,
  version: SnapshotVersion,
  generatedAt: IsoDateTime,
  records: z.array(SnapshotRecord),
});
export type Snapshot = z.infer<typeof Snapshot>;

/** Changes from snapshot version `from` to `to`. Apply removes, then upserts. */
export const Delta = z.looseObject({
  contractVersion: InboundContractVersion,
  from: SnapshotVersion,
  to: SnapshotVersion,
  upserts: z.array(SnapshotRecord),
  removes: z.array(ListingKey),
});
export type Delta = z.infer<typeof Delta>;

// ── Serialisation ────────────────────────────────────────────────────────────

export class ContributionTooLargeError extends Error {
  constructor(readonly bytes: number) {
    super(`Contribution is ${bytes} bytes; the limit is ${MAX_CONTRIBUTION_BYTES} bytes`);
    this.name = 'ContributionTooLargeError';
  }
}

/** Size of a string in UTF-8 bytes. */
export function utf8ByteLength(s: string): number {
  return new TextEncoder().encode(s).byteLength;
}

/**
 * Validate a contribution and serialise it as JSON. Throws a ZodError if it is invalid,
 * or ContributionTooLargeError if the JSON exceeds MAX_CONTRIBUTION_BYTES in UTF-8.
 */
export function serializeContribution(contribution: Contribution): string {
  const json = JSON.stringify(Contribution.parse(contribution));
  const bytes = utf8ByteLength(json);
  if (bytes > MAX_CONTRIBUTION_BYTES) throw new ContributionTooLargeError(bytes);
  return json;
}

/**
 * Server side: parse a raw request body as a Contribution. Throws ContributionTooLargeError
 * if the body exceeds MAX_CONTRIBUTION_BYTES in UTF-8 (checked before JSON parsing), a
 * SyntaxError if it is not JSON, or a ZodError if it does not match the schema.
 */
export function parseContributionBody(body: string): Contribution {
  const bytes = utf8ByteLength(body);
  if (bytes > MAX_CONTRIBUTION_BYTES) throw new ContributionTooLargeError(bytes);
  return Contribution.parse(JSON.parse(body));
}
