/**
 * `@bunnery/encryption`: encrypt in the frontend with a public key. The
 * private half is `@bunnery/encryption/server`.
 *
 * Browser-safe: nothing here imports a Bun or Node API.
 */
export type { Encryptor, EncryptorOptions } from "./encryptor";
export { createEncryptor } from "./encryptor";
export type { DecryptionErrorCode } from "./errors";
export { DecryptionError, EncryptionUnsupportedError } from "./errors";
export type { Encrypted, KeySource, PurposeOptions } from "./types";
