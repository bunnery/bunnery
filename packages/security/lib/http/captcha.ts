/**
 * A CAPTCHA a route requires in code: a marker among the route's callbacks,
 * read by the route stage from the matched route, as `securityProfile()`
 * is, and passed to the CAPTCHA check once the request is admitted.
 */
import type { RouterMiddlewareHandler } from "@bunnery/common";
import type { CaptchaRequirement } from "../captcha/requirement";
import { captchaRequirement } from "../captcha/requirement";

/** Where a marker carries its requirement. */
const REQUIRED: unique symbol = Symbol("bun-security.captcha");

/** A marker callback. */
type Marker = RouterMiddlewareHandler & {
  readonly [REQUIRED]?: CaptchaRequirement;
};

/**
 * Requires a CAPTCHA token on a route: put it among the route's callbacks.
 * With no argument, the first provider `captchaProviders()` registered
 * asks; with a rule's id, that rule of the policy, whatever its paths and
 * profile (its `require` still says when it asks; an id the policy lacks
 * asks with the first provider, logged); with `{ provider, action,
 * minScore }`, that provider, checked for that action and score. It
 * replaces the policy's choice of rule on the route. It only calls
 * `next()`; the route stage reads it before any of the route's callbacks
 * run. Throws a `TypeError` for a malformed argument; a provider that is
 * not registered, or whose answers lack the action or score asked, is a
 * `ConfigError` on the first request.
 *
 * @example
 * ```ts
 * app.post("/signup", requireCaptcha(), signup);
 * app.post("/login", requireCaptcha({ provider: "recaptcha", action: "login", minScore: 0.5 }), login);
 * app.post("/contact", requireCaptcha("contact-form"), contact);
 * ```
 */
export function requireCaptcha(
  required?: CaptchaRequirement,
): RouterMiddlewareHandler {
  const checked = captchaRequirement(required, "requireCaptcha()");
  const marker: RouterMiddlewareHandler = (_req, _res, next) => next();
  Object.defineProperty(marker, REQUIRED, { value: checked });
  return marker;
}

/** The first CAPTCHA requirement among a route's callbacks, if any. */
export function requiredCaptchaOf(
  callbacks: readonly unknown[],
): CaptchaRequirement | undefined {
  for (const callback of callbacks) {
    if (typeof callback === "function") {
      const required = (callback as Marker)[REQUIRED];
      if (required !== undefined) return required;
    }
  }
  return undefined;
}
