/**
 * The injection token and the metadata key of `@bunnery/nest/encryption`.
 *
 * Kept in their own module, importing nothing, so a provider or a test can
 * name the token without pulling in the module or `@bunnery/encryption`. The
 * token is a registered symbol (`Symbol.for`), so two copies of this package
 * loaded side by side still agree on it.
 */

/** Provides the decryptor of `EncryptionModule`. Inject it with `@InjectDecryptor()`. */
export const DECRYPTOR: unique symbol = Symbol.for(
  "@bunnery/nest/encryption:decryptor",
);

/** Where `@Encrypted()` records the options of a handler or a controller. */
export const ENCRYPTED_METADATA = "@bunnery/nest/encryption:encrypted";

/**
 * Provides `EncryptionModule`'s service under a registered symbol, for
 * `AuthModule`'s `encrypted` option: `@bunnery/nest/auth` names it by this
 * token, as importing the service would load `@bunnery/encryption`, which
 * that entry does not need otherwise. Not exported from the entry.
 */
export const ENCRYPTION_SERVICE: unique symbol = Symbol.for(
  "@bunnery/nest/encryption:service",
);
