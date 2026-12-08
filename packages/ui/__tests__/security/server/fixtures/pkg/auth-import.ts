// The negative control for the bundle-safety test's auth markers (#937): a
// value import of bun-auth's server side, which the step-up page must never
// carry; it reaches its handler over HTTP only.
import { sessionStepUp } from "@kingsleyweb/bun-auth/security";

export const leaked = sessionStepUp;
