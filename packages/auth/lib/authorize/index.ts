/**
 * `@bunnery/auth/authorize`: the `authorize` callbacks of @bunnery/jobs'
 * management API, @bunnery/ui's UIs and @bunnery/security's control plane, decided from
 * a better-auth session's roles (the admin plugin) and organisation
 * memberships (the organization plugin).
 *
 * ```ts
 * const rules = roleRules({ admin: ["*"], support: ["queues.read", "jobs.read"] });
 * createJobsApi({ jobs, authorize: authorizeJobsApi(auth, rules) });
 * jobsUi({ api, authorize: authorizeUi(auth, rules) });
 * ```
 *
 * Each helper is also its own entry, so an app imports only what it uses
 * and needs only that package's types: `./authorize/jobs` (@bunnery/jobs),
 * `./authorize/security` (@bunnery/security), `./authorize/ui` (none). This
 * barrel's declarations name both @bunnery/jobs and @bunnery/security.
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
