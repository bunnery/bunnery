/**
 * Compile-time checks of the hosted CAPTCHAs' options, run by
 * `bun run check` (never by `bun test`). Each `@ts-expect-error` is a
 * negative control: if the line it guards ever compiles, the check fails
 * with TS2578.
 */
import type {
  CaptchaAssessment,
  CaptchaFailure,
  CaptchaOptions,
  CaptchaProvider,
} from "../../lib/challenge/index";
import {
  altcha,
  hcaptcha,
  powChallenge,
  turnstile,
} from "../../lib/challenge/index";
import type { ChallengeProvider } from "../../lib/challenge/types";

/** `true` when `A` and `B` are the same type. */
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

/** Compiles only for `true`. */
function assertType<T extends true>(): T | undefined {
  return undefined;
}

// Turnstile answers the widget's action, so it takes one; its options are
// still `CaptchaOptions`, unchanged.
export const withAction: ChallengeProvider = turnstile({
  siteKey: "k",
  secret: "s",
  action: "login",
});
assertType<Equal<Parameters<typeof turnstile>[0], CaptchaOptions>>();

// hCaptcha answers none: an action is a type error.
export const refused: ChallengeProvider = hcaptcha({
  siteKey: "k",
  secret: "s",
  // @ts-expect-error hCaptcha takes no action
  action: "login",
});

const shared: CaptchaOptions = { siteKey: "k", secret: "s", action: "login" };
// @ts-expect-error options typed for Turnstile, with an action, are refused too
export const sharedRefused: ChallengeProvider = hcaptcha(shared);

// Everything else is the same as Turnstile's.
export const plain: ChallengeProvider = hcaptcha({
  siteKey: "k",
  secret: "s",
  hostnames: ["dummy-key-pass"],
  timeoutMs: 1000,
  verifyUrl: "http://127.0.0.1:1/siteverify",
  action: undefined,
});
assertType<
  Equal<
    Omit<Parameters<typeof hcaptcha>[0], "action">,
    Omit<CaptchaOptions, "action">
  >
>();

// Every provider is a CaptchaProvider, still usable as a ChallengeProvider.

export const providers: readonly CaptchaProvider[] = [
  turnstile({ siteKey: "k", secret: "s" }),
  hcaptcha({ siteKey: "k", secret: "s" }),
  powChallenge({ secret: "p".repeat(32) }),
  altcha({ secret: "p".repeat(32) }),
];
assertType<Equal<CaptchaAssessment["score"], number | undefined>>();
assertType<Equal<CaptchaAssessment["reason"], CaptchaFailure | undefined>>();
// @ts-expect-error a reason is one of the listed failures
export const badReason: CaptchaFailure = "nope";
const context = { client: "", risk: 0, hostname: "a" };
export const noExpect = providers[0]!.assess(
  "t",
  // @ts-expect-error minScore is a number
  { minScore: "high" },
  context,
);
