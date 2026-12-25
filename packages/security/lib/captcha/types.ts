/**
 * The policy's `captcha` section: which requests must carry a CAPTCHA token,
 * verified before the handler runs. The providers (and their secrets) are
 * code, `createSecurity`'s `captcha: captchaProviders({ … })`; the rules are
 * policy data that name them.
 */
import type { Duration } from "@bunnery/common";
import type { RuleCondition } from "../rules/types";

/** One CAPTCHA rule. */
export interface CaptchaRulePolicy {
  /** Its id: 1 to 64 letters, digits, `_`, `.` and `-`, starting with a letter or digit. */
  readonly id: string;
  /**
   * The requests it covers: a request-rule condition (`{ path: { equals:
   * "/login" } }`, `all`/`any`/`not`). With {@link profile} too, both must
   * hold. A rule needs one of the two.
   */
  readonly when?: RuleCondition;
  /** The route profile it covers (`"login"`, `"signup"`, a name of the app's own). */
  readonly profile?: string;
  /**
   * The provider, by the name it has in `captchaProviders({ … })`, or
   * alternatives in order (`["turnstile", "pow"]`, 1 to 5): a refusal
   * lists them, and the client solves the first it can. A token names its
   * provider by the field it arrives in or the `x-captcha-provider` header;
   * otherwise it goes to the first listed provider that is up.
   */
  readonly provider: string | readonly string[];
  /**
   * The action the token must have been made for, checked against the
   * provider's answer. Only for a provider whose answers name one
   * (Turnstile, reCAPTCHA v3).
   */
  readonly action?: string;
  /**
   * The lowest score that passes, from 0 (a bot) to 1 (a person). Only for a
   * provider whose answers carry a score (reCAPTCHA v3, hCaptcha
   * Enterprise); an answer with no score then fails.
   */
  readonly minScore?: number;
  /**
   * What happens when the provider cannot answer (a timeout, a network
   * error, a 5xx, or its breaker is open): `"closed"` refuses with `503
   * captcha_unavailable`; `"open"` lets the request through unverified and
   * signals it; `{ fallback }` asks for a token of another registered
   * provider instead (a proof of work needs no third party), accepted while
   * this one is down. An answer that says our own configuration is wrong
   * (a bad secret) is always `"closed"`. Default `"closed"`.
   */
  readonly onUnavailable?: "closed" | "open" | { readonly fallback: string };
  /**
   * A second, interactive provider for a middling score: a pass whose score
   * is under `below` (and at least {@link minScore}) is answered with
   * `captcha_required` for `to`. Only for a first provider whose answers
   * carry a score.
   */
  readonly escalate?: {
    /** The score under which a pass is escalated: above `minScore`, at most 1. */
    readonly below: number;
    /** The provider asked for instead, by its name in `captchaProviders({ … })`. */
    readonly to: string;
  };
  /**
   * When a token is asked for, of the requests the rule covers:
   *
   * - `"always"` (the default): every one;
   * - `{ afterFailures, window, by, for }`: once a key has failed
   *   `afterFailures` sign-ins (`auth.failure`, on the rule's profile when it
   *   names one) within `window`, its requests for `for` (a "CAPTCHA ban",
   *   listed with the bans as `action: "captcha"`);
   * - `"onRisk"`: when the request's risk (the bot signals' points and its
   *   refusing hits, `Decision.risk`) reaches {@link riskAt};
   * - `"onChallenge"`: when the engine would challenge the request, a token
   *   on the request itself instead of the challenge page.
   *
   * A request decided `captcha` by any rule (a list entry, a request rule, a
   * counted rule) is asked by the first rule that covers it, whatever its
   * `require`.
   */
  readonly require?:
    | "always"
    | "onRisk"
    | "onChallenge"
    | {
        /** The failures that ask for a token: a whole number from 1 to 1000. */
        readonly afterFailures: number;
        /** The window they are counted in, its unit written (`"15m"`). */
        readonly window: Duration;
        /**
         * Who they count against: `"username"` (the attempted sign-in name,
         * from `identify()`), `"address"` (the client address), or both,
         * each counted on its own. Default `"address"`.
         */
        readonly by?:
          "username" | "address" | readonly ("username" | "address")[];
        /** How long the key's requests then need a token, its unit written (`"15m"`). */
        readonly for: Duration;
      };
  /** With `require: "onRisk"`, the request risk that asks for a token: a number above 0, at most 1000. */
  readonly riskAt?: number;
  /**
   * After a pass, how long the client is not asked again by this rule: a
   * signed cookie bound to its network and `User-Agent`. Wrong for sign-in,
   * where every attempt should be checked. Default: not remembered.
   */
  readonly remember?: Duration;
  /**
   * `enforce` refuses a request without a good token; `dryRun` verifies
   * the token when there is one and records the outcome, never refusing;
   * `off` turns the rule off. Default `enforce`, or the policy's own mode.
   */
  readonly mode?: "enforce" | "dryRun" | "off";
  /** Lower scopes cannot override or turn it off. Default `false`. */
  readonly locked?: boolean;
}

/** Where a request's token is read, first present first. */
export interface CaptchaTokenPolicy {
  /** The header, or `false` for none. Default `"x-captcha-response"`. */
  readonly header?: string | false;
  /**
   * Whether the provider's own form field (`cf-turnstile-response`,
   * `g-recaptcha-response`, `h-captcha-response`, `altcha`) is read from the
   * parsed body. Default `true`.
   */
  readonly field?: boolean;
  /** A field of a JSON body, or `false` for none. Default `"captchaToken"`. */
  readonly jsonField?: string | false;
}

/** The policy's `captcha` section. */
export interface CaptchaPolicy {
  /** The rules, in order: the first that covers a request applies to it. At most 100. */
  readonly rules?: readonly CaptchaRulePolicy[];
  /** Where the token is read. */
  readonly token?: CaptchaTokenPolicy;
}
