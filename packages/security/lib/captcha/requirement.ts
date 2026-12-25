/**
 * A CAPTCHA a route requires in code: `requireCaptcha()` on @bunnery/common
 * routes and `@RequireCaptcha()` on Nest, checked by the gate through
 * `checkCaptcha()`'s `required`. Its shape is checked here, when the route
 * is registered; the provider it names, when a request first reaches it.
 */

/**
 * What a route requires: a policy CAPTCHA rule by its id (whatever that
 * rule's paths, profile and `require`), or a provider with the action and
 * score it must answer. Every field of the object is optional: `{}` asks
 * with the first provider `captchaProviders()` registered.
 */
export type CaptchaRequirement =
  | string
  | {
      /** The provider, by its name in `captchaProviders()`. Default: the first registered. */
      readonly provider?: string;
      /** The action the answer must name (reCAPTCHA v3 and Enterprise); refused when the provider names none. */
      readonly action?: string;
      /** The lowest score let through, from 0 to 1; refused when the provider answers no score. */
      readonly minScore?: number;
    };

/** The requirement with no option: the first provider registered. */
export const EVERY_PROVIDER: CaptchaRequirement = Object.freeze({});

/** A rule id. */
const RULE_ID_RE = /^[a-z0-9][\w.-]{0,63}$/i;
/** A provider's name. */
const NAME_RE = /^[a-z0-9][\w.-]{0,63}$/i;
/** An action: what reCAPTCHA v3 takes (letters, digits, `/` and `_`). */
const ACTION_RE = /^[\w/]{1,100}$/;
/** The fields an object requirement may have. */
const FIELDS = new Set(["provider", "action", "minScore"]);

/**
 * `required` checked and frozen, for a route: a `TypeError` naming
 * `caller` (`requireCaptcha()`, `@RequireCaptcha()`) for anything else.
 * `undefined` is `{}`.
 */
export function captchaRequirement(
  required: CaptchaRequirement | undefined,
  caller: string,
): CaptchaRequirement {
  if (required === undefined) return EVERY_PROVIDER;
  if (typeof required === "string") {
    if (!RULE_ID_RE.test(required)) {
      throw new TypeError(
        `${caller}: ${JSON.stringify(required)} is not a CAPTCHA rule id (a letter or digit, then letters, digits, "_", "." and "-", at most 64)`,
      );
    }
    return required;
  }
  if (typeof required !== "object" || required === null) {
    throw new TypeError(
      `${caller}: pass a CAPTCHA rule's id, or { provider, action, minScore }`,
    );
  }
  for (const key of Object.keys(required)) {
    if (!FIELDS.has(key)) {
      throw new TypeError(
        `${caller}: unknown option ${JSON.stringify(key)} (provider, action and minScore are known)`,
      );
    }
  }
  const { provider, action, minScore } = required;
  if (
    provider !== undefined &&
    (typeof provider !== "string" || !NAME_RE.test(provider))
  ) {
    throw new TypeError(
      `${caller}: provider must be a provider's name in captchaProviders(); got ${JSON.stringify(provider)}`,
    );
  }
  if (
    action !== undefined &&
    (typeof action !== "string" || !ACTION_RE.test(action))
  ) {
    throw new TypeError(
      `${caller}: action must be 1 to 100 letters, digits, "/" and "_"; got ${JSON.stringify(action)}`,
    );
  }
  if (
    minScore !== undefined &&
    (typeof minScore !== "number" ||
      !Number.isFinite(minScore) ||
      minScore < 0 ||
      minScore > 1)
  ) {
    throw new TypeError(
      `${caller}: minScore must be a number from 0 to 1; got ${JSON.stringify(minScore)}`,
    );
  }
  if (provider === undefined && action === undefined && minScore === undefined)
    return EVERY_PROVIDER;
  return Object.freeze({
    ...(provider === undefined ? {} : { provider }),
    ...(action === undefined ? {} : { action }),
    ...(minScore === undefined ? {} : { minScore }),
  });
}
