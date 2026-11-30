/**
 * Content script → background message carrying a freshly extracted product. The background
 * decides whether anything is sent (see ./sender); the content script never talks to the API.
 */
import { z } from 'zod';
import { ExtractedProduct, RulesVersion } from '@/src/contract';

export const CONTRIBUTE_MESSAGE = 'foodish/contribute/product';

export const ContributeRequest = z.strictObject({
  type: z.literal(CONTRIBUTE_MESSAGE),
  product: ExtractedProduct,
  /** Version of the extract rules that produced the product. */
  rulesVersion: RulesVersion,
});
export type ContributeRequest = z.infer<typeof ContributeRequest>;

/** Content scripts: hand a complete extraction to the background. Never throws. */
export async function offerProduct(product: ExtractedProduct, rulesVersion: string): Promise<void> {
  const message: ContributeRequest = { type: CONTRIBUTE_MESSAGE, product, rulesVersion };
  try {
    await browser.runtime.sendMessage(message);
  } catch {
    // The background may be restarting; the next view will offer it again.
  }
}
