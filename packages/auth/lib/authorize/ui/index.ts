/**
 * `@bunnery/auth/authorize/ui`: the `authorize` option of @bunnery/ui's
 * `jobsUi()`, `securityUi()` and `docsUi()`, from a better-auth session.
 *
 * Its type is written here, from @bunnery/common's `BunRequest` alone, so this
 * entry needs no @bunnery/ui (or @bunnery/jobs) installed; the tests check it against
 * @bunnery/ui's `JobsUiAuthorize`, `SecurityUiAuthorize` and `DocsUiAuthorize`.
 */
import type { BunRequest } from "@bunnery/common";
import type { AuthorizeAuth, AuthRule } from "../rules";
import {
  checkRules,
  needsMemberships,
  resolveSubject,
  ruleApplies,
} from "../rules";

/** What a UI's `authorize` is told: the shape every @bunnery/ui UI passes. */
export interface UiAuthorizeRequestContext {
  /** `true` for a bundle file under `<basePath>/assets/`. */
  readonly asset: boolean;
  /** The request's full path (no query string). */
  readonly path: string;
}

/** A UI's answer: allowed, or refused with `401` (no session) or `403`. */
export type UiAuthorizeDecision =
  | {
      /** Allowed. */
      allow: true;
    }
  | {
      /** Refused. */
      allow: false;
      /** `401` without a session, `403` without a grant. */
      status: 401 | 403;
      /** Why, safe to show. */
      reason: string;
    };

/** The `authorize` option {@link authorizeUi} returns: assignable to each @bunnery/ui UI's. */
export type UiAuthorizer = (
  req: BunRequest,
  context: UiAuthorizeRequestContext,
) => Promise<UiAuthorizeDecision>;

/**
 * A @bunnery/ui UI's `authorize` from the request's better-auth session: `401`
 * without one; `403` unless some rule applying to the user grants anything;
 * allowed otherwise. A UI only serves its page and bundle (its API guards
 * the data, action by action), so who may use any of an API may load its UI.
 * Pass the same rules as the API's.
 *
 * ```ts
 * jobsUi({ api, authorize: authorizeUi(auth, rules) });
 * ```
 *
 * Throws @bunnery/common's `ConfigError` as `authorizeJobsApi` does.
 */
export function authorizeUi(
  auth: AuthorizeAuth,
  rules: readonly AuthRule[],
): UiAuthorizer {
  checkRules("authorizeUi", auth, rules);
  const memberships = needsMemberships(rules);

  return async (req) => {
    const who = await resolveSubject(auth, req, memberships);
    if (!who) {
      return { allow: false, status: 401, reason: "sign in to load this page" };
    }
    return rules.some((rule) => ruleApplies(rule, who) !== null)
      ? { allow: true }
      : { allow: false, status: 403, reason: "not allowed to load this page" };
  };
}
