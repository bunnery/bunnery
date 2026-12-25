/**
 * `@bunnery/auth/security`: better-auth beside @bunnery/security and
 * @bunnery/cache (the README's "@bunnery/security and @bunnery/cache" section).
 *
 * - `authOperator(auth)`: `createSecurityApi`'s `authenticate`, the session's
 *   user as the operator.
 * - `authOperatorNames(auth)`: its `operatorNames`, other operators named
 *   from better-auth's users by the same rule, one query per lookup.
 * - `sessionStepUp(auth, { maxAge, challenge, factors })`: its `stepUp`, a
 *   session created within `maxAge`, and made with `factors` when given.
 * - `sessionFactors()`: the better-auth plugin recording each session's
 *   factors, which `factors` reads.
 * - `stepUpHandler(auth)`: the routes a step-up page calls to sign the
 *   signed-in user in again (a password, then a TOTP code) without signing
 *   the tab that asked out.
 * - `authSignInProfiles(auth)`: better-auth's sign-in routes marked with
 *   @bunnery/security's profiles, and the attempted username for `identify`.
 * - `authSessions(auth)`: its `sessions`, the idle timeout's hooks: the
 *   session ended (and its cookies cleared) when the operator is signed out,
 *   and a locked screen unlocked with the account's password or code.
 * - `authRateLimitStorage(cache)`: better-auth's own limiter counted on
 *   @bunnery/cache, for an app without @bunnery/security.
 *
 * Bun only. Nothing here imports @bunnery/security or @bunnery/cache at load: each is
 * required when the function that needs it is called
 * (`authSignInProfiles` @bunnery/security, `authRateLimitStorage` @bunnery/cache), and
 * the types are @bunnery/auth's own, shaped as theirs.
 */
export { authOperator, authOperatorNames } from "./operator";
export type { AuthOperator, AuthOperatorOptions } from "./operator";
export {
  authRateLimitStorage,
  DEFAULT_RATE_LIMIT_NAMESPACE,
} from "./rateLimit";
export type {
  AuthRateLimitStorage,
  AuthRateLimitStorageOptions,
} from "./rateLimit";
export { authSignInProfiles, DEFAULT_SIGN_IN_PROFILES } from "./signIn";
export type {
  AuthSignInProfiles,
  AuthSignInProfilesOptions,
  SignInIdentity,
  SignInProfileName,
} from "./signIn";
export { sessionFactors } from "./factors";
export type { AuthFactor, SessionFactorsOptions } from "./factors";
export { authSessions } from "./sessions";
export type { AuthSessions } from "./sessions";
export { sessionStepUp } from "./stepUp";
export type { SessionStepUp, SessionStepUpOptions } from "./stepUp";
export { stepUpHandler } from "./stepUpHandler";
export type { StepUpHandler, StepUpHandlerOptions } from "./stepUpHandler";
