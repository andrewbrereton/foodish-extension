/**
 * Product identity from the page's schema.org Product JSON-LD: GTIN, SKU, name, brand and
 * price. The paths come from the `jsonld` alternatives in the active extract rules, so a
 * rules update can follow a change in the retailer's JSON-LD without a code release. The
 * rules engine validates the GTIN check digit and drops an invalid one.
 */
import type { Retailer } from '@/src/contract';
import { activeRules, applyRules, findJsonLdProduct } from './rules';
import type { Alternative, ExtractRules, FieldName } from './rules-schema';

export interface ProductIdentity {
  gtin?: string;
  sku?: string;
  name?: string;
  brand?: string;
  price?: number;
}

const IDENTITY_FIELDS = ['gtin', 'sku', 'name', 'brand', 'price'] as const satisfies FieldName[];

/** The retailer's product rules for the identity fields, keeping only JSON-LD alternatives. */
function jsonLdRules(rules: ExtractRules, retailer: Retailer): ExtractRules {
  const fields: Partial<Record<FieldName, Alternative[]>> = {};
  const all = rules.retailers[retailer]?.product?.fields ?? {};
  for (const field of IDENTITY_FIELDS) {
    const alts = all[field]?.filter((a) => a.source === 'jsonld');
    if (alts && alts.length > 0) fields[field] = alts;
  }
  return { ...rules, retailers: { [retailer]: { product: { fields } } } };
}

/**
 * Read the product identity from the first schema.org Product in the page's JSON-LD.
 * Returns undefined if the page has no Product block; fields that are missing or invalid
 * (including a GTIN with a bad check digit) are left out.
 */
export function findProduct(
  doc: ParentNode,
  retailer: Retailer,
  rules: ExtractRules = activeRules().rules,
): ProductIdentity | undefined {
  if (!findJsonLdProduct(doc)) return undefined;
  const { fields } = applyRules(doc, retailer, 'product', jsonLdRules(rules, retailer));
  const identity: ProductIdentity = {};
  for (const field of IDENTITY_FIELDS) {
    if (fields[field] !== undefined) Object.assign(identity, { [field]: fields[field] });
  }
  return identity;
}
