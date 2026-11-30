/**
 * Public entry point of the wire contract. The backend imports this directory via a git
 * submodule, so everything here must run in browsers and Cloudflare Workers alike:
 * WebCrypto and TextEncoder only, no Node or DOM APIs, and zod as the only dependency.
 */
export { isValidGtin, toGtin14 } from './gtin';
export {
  canonicalContent,
  canonicalNumber,
  contentHash,
  HASH_VERSION,
  type HashInput,
  normaliseText,
} from './hash';
export * from './schemas';
export { CONTRACT_VERSION, MAX_CONTRIBUTION_BYTES } from './version';
