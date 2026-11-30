/**
 * Contribution (issues #16 to #18). Content scripts use toExtractedProduct and offerProduct;
 * the background uses setupContribution (./background).
 */
export { toExtractedProduct } from './extracted';
export { CONTRIBUTE_MESSAGE, ContributeRequest, offerProduct } from './messages';
export {
  CONFIRM_ENDPOINT,
  CONTRIBUTE_ENDPOINT,
  createSender,
  type Decision,
  decide,
  type Outcome,
} from './sender';
export { getContributeEnabled, setContributeEnabled } from './settings';
