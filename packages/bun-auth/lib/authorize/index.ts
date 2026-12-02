/**
 * `@kingsleyweb/bun-auth/authorize`: the `authorize` callbacks of bun-jobs'
 * management API, bun-ui's UIs and bun-security's control plane, decided from
 * a better-auth session's roles (the admin plugin) and organisation
 * memberships (the organization plugin) (`docs/plans/bun-auth/README.md` §9).
 *
 * ```ts
 * const rules = roleRules({ admin: ["*"], support: ["queues.read", "jobs.read"] });
 * createJobsApi({ jobs, authorize: authorizeJobsApi(auth, rules) });
 * jobsUi({ api, authorize: authorizeUi(auth, rules) });
 * ```
 *
 * Each helper is also its own entry, so an app imports only what it uses
 * and needs only that package's types: `./authorize/jobs` (bun-jobs),
 * `./authorize/security` (bun-security), `./authorize/ui` (none). This
 * barrel's declarations name both bun-jobs and bun-security.
 */
export { authorizeJobsApi } from "./jobs/index";
export { roleRules } from "./rules";
export type {
  AnyPermission,
  AuthMembership,
  AuthorizeAuth,
  AuthRule,
  AuthRuleOrganization,
  AuthSubject,
} from "./rules";
export { authorizeSecurityApi } from "./security/index";
export type {
  AuthorizeSecurityApiOptions,
  SecurityApiAuth,
} from "./security/index";
export { authorizeUi } from "./ui/index";
export type {
  UiAuthorizeDecision,
  UiAuthorizer,
  UiAuthorizeRequestContext,
} from "./ui/index";
