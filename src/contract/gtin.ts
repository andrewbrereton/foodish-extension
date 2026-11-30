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
