/**
 * `@kingsleyweb/bun-auth/authorize/jobs`: bun-jobs' `createJobsApi`
 * `authorize`, from a better-auth session. Types only from bun-jobs (an
 * optional peer this entry needs); nothing of it is loaded at run time.
 */
import type { BunRequest } from "@kingsleyweb/bun-common";
import type {
  JobsApiAction,
  JobsApiAuthorize,
  JobsApiAuthorizeContext,
  JobsApiAuthorizeResult,
} from "@kingsleyweb/bun-jobs";
import type { AuthorizeAuth, AuthRule, AuthSubject } from "../rules";
import { checkRules, grants, needsMemberships, resolveSubject } from "../rules";

/**
 * `createJobsApi`'s `authorize`, decided from the request's better-auth
 * session: `{ allow: false, status: 401 }` without one, `403` when no rule
 * grants the context's `action` (`queues.read`, `jobs.retry`, …), allowed
 * otherwise.
 *
 * ```ts
 * createJobsApi({ jobs, authorize: authorizeJobsApi(auth, roleRules({ admin: ["*"], support: ["queues.read", "jobs.read"] })) });
 * ```
 *
 * An HTTP request's session is read once however often the API asks
 * (`GET /queues` asks per queue). A WebSocket's is read on every call, so a
 * session revoked while the socket is open stops its next subscription.
 * Throws bun-common's `ConfigError` for a rule allowing nothing, or one
 * naming an organisation on an instance without the organization plugin.
 */
export function authorizeJobsApi(
  auth: AuthorizeAuth,
  rules: readonly AuthRule<JobsApiAction>[],
): JobsApiAuthorize {
  checkRules("authorizeJobsApi", auth, rules);
  const memberships = needsMemberships(rules);
  const perRequest = new WeakMap<BunRequest, Promise<AuthSubject | null>>();

  return async (
    req: BunRequest,
    context: JobsApiAuthorizeContext,
  ): Promise<JobsApiAuthorizeResult> => {
    let subject: Promise<AuthSubject | null> | undefined =
      context.transport === "http" ? perRequest.get(req) : undefined;
    if (!subject) {
      subject = resolveSubject(auth, req, memberships);
      if (context.transport === "http") {
        perRequest.set(req, subject);
      }
    }
    const who = await subject;
    if (!who) {
      return {
        allow: false,
        status: 401,
        reason: "sign in to use the jobs API",
      };
    }
    return grants(rules, who, context.action)
      ? { allow: true }
      : { allow: false, status: 403, reason: `not allowed: ${context.action}` };
  };
}
