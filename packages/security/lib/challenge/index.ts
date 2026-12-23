/**
 * `@bunnery/security/challenge`: challenges.
 *
 * - {@link challenges}: the flow `createSecurity`'s `challenge` option takes
 *   — the challenge page or problem, the answer endpoint, the clearance;
 * - providers: {@link powChallenge} (proof of work, ALTCHA's v1 wire
 *   format, no third party), {@link turnstile} and {@link hcaptcha} (hosted,
 *   verified over `fetch`), or one's own {@link ChallengeProvider};
 * - {@link challengePage}, {@link challengeCsp}: the page under its strict
 *   CSP, for an app that renders its own.
 * - {@link solvePow}, {@link answerChallenge}: answering the proof of work
 *   from a browser; import them from `@bunnery/security/challenge/browser`
 *   there, which has no server import.
 *
 * Without a flow, every `challenge` action falls back to a `block`.
 */
export {
  type CaptchaOptions,
  hcaptcha,
  turnstile,
  type VerifyFetch,
} from "./captcha";
export {
  clearanceNetwork,
  clearanceRefusal,
  type ClearanceSubject,
  mintClearance,
} from "./clearance";
export {
  type ChallengeAnswer,
  type ChallengeFlow,
  challenges,
  type ChallengesOptions,
  DEFAULT_CHALLENGE_PATH,
  DEFAULT_CLEARANCE_COOKIE,
  DEFAULT_CLEARANCE_HEADER,
} from "./flow";
export {
  answerChallenge,
  type AnswerChallengeOptions,
  ChallengeAnswerError,
  type ChallengeClearance,
  type ChallengeProblem,
  type ChallengeProblemChallenge,
  isChallengeProblem,
  powAnswer,
  solvePow,
  type SolvePowOptions,
} from "./browser/index";
export { challengeCsp, challengePage, type ChallengePageOptions } from "./page";
export {
  type PowChallengeData,
  type PowChallengeOptions,
  powChallenge,
  solvePowChallenge,
} from "./pow";
export type {
  ChallengeContext,
  ChallengeDescriptor,
  ChallengeProvider,
  ChallengeVerdict,
} from "./types";
