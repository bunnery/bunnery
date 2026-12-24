/**
 * `@bunnery/auth/ui`: what a better-auth instance serves, described for
 * sign-in pages. `describeAuth(auth)` resolves the plain JSON the pages read
 * (no secret, no function, cached per instance); `describeAuthHandler(auth)`
 * serves it from one route, for pages on another origin. Bun only.
 */
export { describeAuth } from "./describe";
export { describeAuthHandler } from "./handler";
export type { AuthUiDescription, AuthUiField } from "./types";
