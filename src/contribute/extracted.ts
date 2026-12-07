/**
 * Content scripts: turn one product page's extraction into the ExtractedProduct a
 * contribution carries, or null when the extraction is partial or failed.
 *
 * A contribution must describe the product as the page shows it. Without a name and a SKU,
 * or when a field the contentHash covers was found but unreadable, nothing is contributed: a
 * half-read page would otherwise look like a changed product.
 *
 * When ingredients and nutrition are both simply absent from the page data (not found, rather
 * than found and unreadable), the product is contributed as unknown: `ingredientsRaw: null` and every
 * nutrient null. That lets the backend count products with no ingredient text (#62). Some
 * of them show their ingredients only in a pack image, but the page data looks the same
 * either way, so `ingredientsIsImage` stays false rather than guessed (docs/retailer-data.md).
 */
import { ExtractedProduct, type Retailer } from '@/src/contract';
import type { ApplyResult, FieldFailure, ProductIdentity } from '@/src/extract';

/** Fields whose 'invalid' failure blocks a contribution (they are hashed). */
const HASHED: readonly FieldFailure['field'][] = [
  'ingredients',
  'nutrition',
  'packSize',
  'allergensContains',
  'allergensMayContain',
];

const NONE = {
  energyKj: null,
  proteinG: null,
  fatTotalG: null,
  fatSaturatedG: null,
  carbohydrateG: null,
  sugarsG: null,
  sodiumMg: null,
} as const;

/**
 * No nutrition panel in the page data. Every nutrient is null ("not stated" in the
 * contract); the basis carries no information when nothing is stated.
 */
const NUTRITION_NOT_STATED: ExtractedProduct['nutrition'] = {
  basis: '100g',
  per100: NONE,
  perServe: null,
};

export function toExtractedProduct(
  retailer: Retailer,
  result: ApplyResult,
  identity: ProductIdentity | undefined,
  now: Date = new Date(),
): ExtractedProduct | null {
  const { fields, failures } = result;
  // A stale or unverified embedded script: the page data may be another product's.
  if (failures.some((f) => f.field === 'page')) return null;
  if (failures.some((f) => f.reason === 'invalid' && HASHED.includes(f.field))) {
    return null;
  }

  const retailerSku = fields.sku ?? identity?.sku;
  const name = fields.name ?? identity?.name;
  if (!retailerSku || !name) return null;
  // Only the no-data case (neither ingredients nor nutrition) is sent as unknown. One without
  // the other is more likely a half-read page or broken rules than a product with no data.
  if (!fields.ingredients !== !fields.nutrition) return null;

  const gtin = fields.gtin ?? identity?.gtin;
  const candidate: ExtractedProduct = {
    retailer,
    retailerSku,
    ...(gtin !== undefined ? { gtin } : {}),
    name,
    brand: fields.brand ?? identity?.brand ?? null,
    packSize: fields.packSize ?? null,
    servingSize: fields.servingSize ?? null,
    ingredientsRaw: fields.ingredients ?? null,
    // Never inferred: no data signal tells image-only apart from no data (#62).
    ingredientsIsImage: false,
    allergens: {
      contains: fields.allergensContains ?? [],
      mayContain: fields.allergensMayContain ?? [],
    },
    nutrition: fields.nutrition ?? NUTRITION_NOT_STATED,
    hsr: fields.hsr ?? null,
    ...(fields.categoryPath !== undefined ? { categoryPath: fields.categoryPath } : {}),
    extractedAt: now.toISOString(),
  };
  const parsed = ExtractedProduct.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}
