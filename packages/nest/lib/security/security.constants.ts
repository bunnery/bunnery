/**
 * Injection tokens and metadata keys of `@bunnery/nest/security`.
 *
 * Kept in their own module, importing nothing, so a provider or a test can
 * name a token without pulling in the module or `@bunnery/security`.
 * The tokens are registered symbols (`Symbol.for`), so two copies of this
 * package loaded side by side still agree on them.
 */

/** Provides the engine (`Security`). Inject it with `@InjectSecurity()`. */
export const BUN_SECURITY: unique symbol = Symbol.for("@bunnery/nest/security");

/** Provides the options `SecurityModule` was configured with. */
export const BUN_SECURITY_OPTIONS: unique symbol = Symbol.for(
  "@bunnery/nest/security:options",
);

/**
 * Provides the partner verification `SecurityModule` was given
 * (`partners`), or `undefined`. Inject it with `@InjectPartners()`.
 */
export const BUN_PARTNERS: unique symbol = Symbol.for(
  "@bunnery/nest/security:partners",
);
/** Where `@PartnerRoute()` records what a route requires of partner calls. */
export const PARTNER_ROUTE_METADATA = "bun-security:partner-route";
/** Where `@SecurityProfile()` records a route's profile. */
export const SECURITY_PROFILE_METADATA = "bun-security:profile";

/** Where `@RequireCaptcha()` records the CAPTCHA a route requires. */
export const REQUIRE_CAPTCHA_METADATA = "bun-security:captcha";

/** Where `@SkipSecurity()` records what a route skips. */
export const SKIP_SECURITY_METADATA = "bun-security:skip";

/**
 * Provides the route stage as a router handler for a mount that Nest's guards
 * never reach: `AuthModule` puts it on better-auth's base path, ahead of
 * better-auth. `@bunnery/nest/auth` names it by this token, as importing the
 * service would load `@bunnery/security`, which that entry does not need
 * otherwise. Not exported from the entry.
 */
export const SECURITY_ROUTE_STAGE: unique symbol = Symbol.for(
  "@bunnery/nest/security:route-stage",
);

/** The handlers that run the route stage on a mount of their own. */
const mountStages = new WeakSet<object>();

/**
 * Marks `handler` as running `SecurityModule`'s route stage on its mount
 * (`AuthModule`'s, ahead of better-auth), so the head middleware leaves the
 * requests that reach it to it. Not exported from the entry.
 */
export function markRouteStage<THandler extends object>(
  handler: THandler,
): THandler {
  mountStages.add(handler);
  return handler;
}

/** Whether `handler` runs the route stage on its mount (see {@link markRouteStage}). */
export function isRouteStage(handler: object): boolean {
  return mountStages.has(handler);
}
