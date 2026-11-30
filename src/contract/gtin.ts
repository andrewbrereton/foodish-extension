const GTIN_LENGTHS = new Set([8, 12, 13, 14]);

/**
 * True if `gtin` is an all-digit GTIN-8, GTIN-12 (UPC-A), GTIN-13 (EAN-13) or GTIN-14
 * with a correct GS1 mod-10 check digit. No trimming or padding is done.
 */
export function isValidGtin(gtin: string): boolean {
  if (!/^\d+$/.test(gtin) || !GTIN_LENGTHS.has(gtin.length)) return false;
  // Weights alternate 3, 1, 3, … starting from the digit just left of the check digit.
  let sum = 0;
  for (let i = gtin.length - 2, weight = 3; i >= 0; i--, weight = 4 - weight) {
    sum += Number(gtin[i]) * weight;
  }
  const check = (10 - (sum % 10)) % 10;
  return check === Number(gtin[gtin.length - 1]);
}

/**
 * The GTIN-14 form of a valid GTIN-8, -12, -13 or -14, for matching: left-padded with
 * zeros to 14 digits, as GS1 specifies, so "9300633627164" (EAN-13) and "09300633627164"
 * compare equal. Returns null for an invalid GTIN. Keep the original as published for
 * display and contributions; use this only to compare or index.
 *
 * Padding never changes the indicator digit (the first of 14). Woolworths often publishes
 * a GTIN-14 with indicator digit 1 (e.g. "19361485000878") where the pack and Coles carry
 * the EAN-13. In GS1 terms a non-zero indicator is a different trade item (usually an
 * outer case), with its own check digit, so the two are deliberately not made equal here:
 * matching across that difference has to go through the retailer listing (retailer + SKU).
 */
export function toGtin14(gtin: string): string | null {
  return isValidGtin(gtin) ? gtin.padStart(14, '0') : null;
}
