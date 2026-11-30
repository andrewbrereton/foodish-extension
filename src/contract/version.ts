/**
 * Version of the wire contract. Every payload and the manifest carry it.
 * Bump it only for additive changes (see src/contract/README.md).
 */
export const CONTRACT_VERSION = 1;

/** Maximum size of a serialised contribution, in UTF-8 bytes. The server enforces the same limit. */
export const MAX_CONTRIBUTION_BYTES = 16384;
