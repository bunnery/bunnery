/**
 * `captchaProviders()`: the CAPTCHA providers the policy's `captcha` rules
 * name, for `createSecurity`'s `captcha` option. The providers hold the
 * secrets, so they are code; the rules that name them are policy.
 *
 * ```ts
 * createSecurity({
 *   policy,
 *   captcha: captchaProviders({
 *     turnstile: turnstile({ siteKey, secret: process.env.TURNSTILE_SECRET! }),
 *     pow: altcha({ secret: process.env.POW_SECRET! }),
 *   }),
 * });
 * ```
 */
import { ConfigError, toDurationMs } from "@bunnery/common";
import type { Duration } from "@bunnery/common";
import type { CaptchaProvider } from "../challenge/types";

/** The remembered pass's default cookie name (`__Host-` before it over HTTPS). */
export const DEFAULT_CAPTCHA_COOKIE = "bun-security-captcha";

/** The header an API client sends its remembered pass in. */
export const DEFAULT_CAPTCHA_CLEARANCE_HEADER = "x-security-captcha";

/** How a provider that keeps failing to answer is marked down (`captchaProviders()`'s `breaker`). */
export interface CaptchaBreakerOptions {
  /** How many unavailable answers in a row mark it down. Default `5`. */
  readonly failures?: number;
  /** How close together they must come: a longer gap starts the count again. Default `"30s"`. */
  readonly window?: Duration;
  /** How long it stays down, answered by the rule's `onUnavailable` with no call, before one trial call. Default `"30s"`. */
  readonly cooldown?: Duration;
}

/** A breaker's settings, resolved. */
export interface CaptchaBreaker {
  /** Unavailable answers in a row that open it. */
  readonly failures: number;
  /** The longest gap between them, ms. */
  readonly windowMs: number;
  /** How long it stays open, ms. */
  readonly cooldownMs: number;
}

/** Options for {@link captchaProviders}. */
export interface CaptchaProvidersOptions {
  /**
   * The key a rule's `remember` signs its pass with: at least 32
   * characters, the same across instances. Default the challenge flow's
   * (`createSecurity`'s `challenge`) secret; a policy with `remember` and
   * neither is refused.
   */
  readonly secret?: string;
  /**
   * Accept the providers' published test keys, for every provider here
   * (each provider's own `testMode` otherwise). Never in production.
   * Default: each provider's own.
   */
  readonly testMode?: boolean;
  /** The remembered pass's cookie. Default `bun-security-captcha` (`__Host-` before it over HTTPS). */
  readonly cookie?: string;
  /** The header an API client sends its remembered pass in. Default `x-security-captcha`. */
  readonly header?: string;
  /**
   * Each provider's breaker: after `failures` unavailable answers in a row
   * (5, each within `window` of the last, 30 s), the provider is down for
   * `cooldown` (30 s), then one trial call decides. In memory, per process.
   * `false` turns it off. Default on.
   */
  readonly breaker?: CaptchaBreakerOptions | false;
}

/** The providers {@link captchaProviders} registers. */
export interface CaptchaProviders {
  /** The providers, by the name the policy's rules use. */
  readonly providers: ReadonlyMap<string, CaptchaProvider>;
  /** The remembered pass's key, when given. */
  readonly secret: string | undefined;
  /** Whether the providers' test keys are accepted, when set. */
  readonly testMode: boolean | undefined;
  /** The remembered pass's cookie name. */
  readonly cookie: string;
  /** The remembered pass's header name, lower case. */
  readonly header: string;
  /** The breaker's settings; `undefined` when it is off. */
  readonly breaker: CaptchaBreaker | undefined;
}

/** A provider's name. */
const NAME_RE = /^[a-z0-9][\w.-]{0,63}$/i;
/** A cookie name. */
const COOKIE_RE = /^[\w!#$%&'*+.^`|~-]{1,64}$/;
/** A header name. */
const HEADER_RE = /^[\w!#$%&'*+.^`|~-]{1,64}$/;

/** Whether `value` looks like a CAPTCHA provider. */
function isCaptchaProvider(value: unknown): value is CaptchaProvider {
  return (
    typeof value === "object" &&
    value !== null &&
    "assess" in value &&
    typeof value.assess === "function" &&
    "issue" in value &&
    typeof value.issue === "function" &&
    "field" in value &&
    typeof value.field === "string" &&
    "answers" in value &&
    typeof value.answers === "object"
  );
}

/**
 * The CAPTCHA providers, by name, for `createSecurity`'s `captcha`. Throws
 * a `ConfigError` for no provider, a bad name, something that is not a
 * provider of this package (`turnstile()`, `hcaptcha()`, `recaptcha()`,
 * `altcha()` or one with `assess`), or a bad option.
 */
export function captchaProviders(
  providers: Readonly<Record<string, CaptchaProvider>>,
  options: CaptchaProvidersOptions = {},
): CaptchaProviders {
  if (typeof providers !== "object" || providers === null) {
    throw new ConfigError(
      "captchaProviders(): pass the providers by name, as { turnstile: turnstile({ … }) }",
    );
  }
  const map = new Map<string, CaptchaProvider>();
  for (const [name, provider] of Object.entries(providers)) {
    if (!NAME_RE.test(name)) {
      throw new ConfigError(
        `captchaProviders(): ${JSON.stringify(name)} is not a provider name (1 to 64 letters, digits, "_", "." and "-", starting with a letter or digit)`,
      );
    }
    if (!isCaptchaProvider(provider)) {
      throw new ConfigError(
        `captchaProviders(): ${name} is not a CAPTCHA provider; use turnstile(), hcaptcha(), recaptcha(), altcha() or a provider with assess()`,
      );
    }
    map.set(name, provider);
  }
  if (map.size === 0) {
    throw new ConfigError("captchaProviders(): register at least one provider");
  }
  const { secret } = options;
  if (
    secret !== undefined &&
    (typeof secret !== "string" || secret.length < 32)
  ) {
    throw new ConfigError(
      "captchaProviders(): secret must be at least 32 characters",
    );
  }
  if (options.testMode !== undefined && typeof options.testMode !== "boolean") {
    throw new ConfigError("captchaProviders(): testMode must be true or false");
  }
  const cookie = options.cookie ?? DEFAULT_CAPTCHA_COOKIE;
  if (!COOKIE_RE.test(cookie)) {
    throw new ConfigError(
      `captchaProviders(): cookie must be a cookie name; got ${JSON.stringify(cookie)}`,
    );
  }
  const header = options.header ?? DEFAULT_CAPTCHA_CLEARANCE_HEADER;
  if (!HEADER_RE.test(header)) {
    throw new ConfigError(
      `captchaProviders(): header must be a header name; got ${JSON.stringify(header)}`,
    );
  }
  return Object.freeze({
    providers: map,
    secret,
    testMode: options.testMode,
    cookie,
    header: header.toLowerCase(),
    breaker: resolveBreaker(options.breaker),
  });
}

/** The breaker's settings, checked. */
function resolveBreaker(
  breaker: CaptchaBreakerOptions | false | undefined,
): CaptchaBreaker | undefined {
  if (breaker === false) return undefined;
  if (
    breaker !== undefined &&
    (typeof breaker !== "object" || breaker === null)
  ) {
    throw new ConfigError(
      "captchaProviders(): breaker must be { failures, window, cooldown } or false",
    );
  }
  const failures = breaker?.failures ?? 5;
  if (!Number.isInteger(failures) || failures < 1 || failures > 1000) {
    throw new ConfigError(
      `captchaProviders(): breaker.failures must be a whole number from 1 to 1000; got ${String(failures)}`,
    );
  }
  const windowMs = toDurationMs(
    breaker?.window ?? "30s",
    "captchaProviders(): breaker.window",
  );
  const cooldownMs = toDurationMs(
    breaker?.cooldown ?? "30s",
    "captchaProviders(): breaker.cooldown",
  );
  for (const [name, ms] of [
    ["window", windowMs],
    ["cooldown", cooldownMs],
  ] as const) {
    if (ms < 1000 || ms > 3_600_000) {
      throw new ConfigError(
        `captchaProviders(): breaker.${name} must be from a second to an hour`,
      );
    }
  }
  return Object.freeze({ failures, windowMs, cooldownMs });
}
