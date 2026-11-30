/**
 * Content scripts: turn one product page's extraction into the ExtractedProduct a
 * contribution carries, or null when the extraction is partial or failed.
 *
 * A contribution must describe the product as the page shows it. If a core field could not
 * be read (the ingredients, the nutrition panel, the name or the SKU), or a field the
 * contentHash covers was found but unreadable, nothing is contributed: a half-read page
 * would otherwise look like a changed product.
 */
import { ExtractedProduct, type Retailer } from '@/src/contract';
import type { ApplyResult, FieldFailure, ProductIdentity } from '@/src/extract';

/** Fields whose 'invalid' failure blocks a contribution (they are hashed). */
const HASHED_OPTIONAL: readonly FieldFailure['field'][] = [
  'packSize',
  'allergensContains',
  'allergensMayContain',
];

export function toExtractedProduct(
  retailer: Retailer,
  result: ApplyResult,
  identity: ProductIdentity | undefined,
  now: Date = new Date(),
): ExtractedProduct | null {
  const { fields, failures } = result;
  // A stale or unverified embedded script: the page data may be another product's.
  if (failures.some((f) => f.field === 'page')) return null;
  if (failures.some((f) => f.reason === 'invalid' && HASHED_OPTIONAL.includes(f.field))) {
    return null;
  }

  const retailerSku = fields.sku ?? identity?.sku;
  const name = fields.name ?? identity?.name;
  // Image-only ingredients aren't detected by the extract rules yet, so text is required.
  if (!retailerSku || !name || !fields.ingredients || !fields.nutrition) return null;

  const gtin = fields.gtin ?? identity?.gtin;
  const candidate: ExtractedProduct = {
    retailer,
    retailerSku,
    ...(gtin !== undefined ? { gtin } : {}),
    name,
    brand: fields.brand ?? identity?.brand ?? null,
    packSize: fields.packSize ?? null,
    servingSize: fields.servingSize ?? null,
    ingredientsRaw: fields.ingredients,
    ingredientsIsImage: false,
    allergens: {
      contains: fields.allergensContains ?? [],
      mayContain: fields.allergensMayContain ?? [],
    },
    nutrition: fields.nutrition,
    hsr: fields.hsr ?? null,
    ...(fields.categoryPath !== undefined ? { categoryPath: fields.categoryPath } : {}),
    extractedAt: now.toISOString(),
  };
  const parsed = ExtractedProduct.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}
