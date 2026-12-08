/**
 * Injection tokens and metadata keys of `@kingsleyweb/bun-nest/auth`.
 *
 * Kept in their own module, importing nothing, so a provider or a test can
 * name a token without pulling in the module or `@kingsleyweb/bun-auth`. The
 * tokens are registered symbols (`Symbol.for`), so two copies of this
 * package loaded side by side still agree on them.
 */

/** Provides the app's `betterAuth()` instance. Inject it with `@InjectAuth()`. */
export const AUTH: unique symbol = Symbol.for("@kingsleyweb/bun-nest/auth");

/** Where `@AllowAnonymous()` records that a handler or controller lets a request without a session through. */
export const ALLOW_ANONYMOUS_METADATA = "bun-auth:allow-anonymous";

/** Where `@RequireRoles()` records the roles a handler or controller requires. */
export const REQUIRE_ROLES_METADATA = "bun-auth:require-roles";
