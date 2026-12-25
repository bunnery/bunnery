/**
 * Compile-time checks of the browser's CAPTCHA types, run by
 * `bun run check` (never by `bun test`): the refusal the browser reads is
 * the one the gate writes, both ways, so neither side can drift alone.
 * Each `@ts-expect-error` is a negative control.
 */
import type {
  CaptchaProblem as ServerProblem,
  CaptchaProblemProvider as ServerProvider,
} from "../../lib/index";
import type {
  CaptchaLoader,
  CaptchaProblem,
  CaptchaProblemProvider,
  CaptchaWidget,
} from "../../lib/challenge/browser/index";
import {
  renderCaptcha,
  turnstileLoader,
} from "../../lib/challenge/browser/index";
import type { CaptchaRetryOptions } from "../../lib/client/index";

/** Compiles only for `true`. */
function assertType<T extends true>(): T | undefined {
  return undefined;
}

/** `true` when `A` is assignable to `B`. */
type Assignable<A, B> = [A] extends [B] ? true : false;

// The gate's refusal is what the browser reads, and the other way round.
assertType<Assignable<ServerProblem, CaptchaProblem>>();
assertType<Assignable<CaptchaProblem, ServerProblem>>();
assertType<Assignable<ServerProvider, CaptchaProblemProvider>>();
assertType<Assignable<CaptchaProblemProvider, ServerProvider>>();

// A loader draws a widget; renderCaptcha returns one.
export const _loader: CaptchaLoader = turnstileLoader;
export const _widget: CaptchaWidget = renderCaptcha(
  {},
  {
    provider: "turnstile",
    field: "cf-turnstile-response",
    data: { siteKey: "k" },
  },
);

// solve may give up with undefined, or answer later.
export const _solve: CaptchaRetryOptions["solve"] = async () => undefined;

// @ts-expect-error: a refusal's code is one of three.
export const _code: CaptchaProblem["code"] = "challenge_required";

// @ts-expect-error: a solution needs its token.
export const _noToken: Awaited<ReturnType<CaptchaRetryOptions["solve"]>> = {
  header: "x",
};
