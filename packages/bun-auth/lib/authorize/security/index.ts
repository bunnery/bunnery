/**
 * `@kingsleyweb/bun-auth/authorize/security`: bun-security's
 * `createSecurityApi` `authenticate` and `authorize`, from a better-auth
 * session. Types only from bun-security (an optional peer this entry needs);
 * nothing of it is loaded at run time.
 */
import type { SecurityApiOptions } from "@kingsleyweb/bun-security/control";
import type {
  PolicyScopeId,
  SecurityApiPermission,
} from "@kingsleyweb/bun-security/control/contract";
import type { AuthorizeAuth, AuthRule, AuthSubject } from "../rules";
import { ConfigError } from "@kingsleyweb/bun-common/lib/errors";
import {
  allows,
  checkRules,
  needsMemberships,
  resolveSubject,
  ruleApplies,
} from "../rules";

/** Options for {@link authorizeSecurityApi}. */
export interface AuthorizeSecurityApiOptions {
  /**
   * Where an organisation's grants apply, by organisation id or slug: the
   * bun-security scopes (`global`, `group:<id>`, `service:<id>`) a rule naming
   * that organisation grants on, matched exactly (`global` covers every
   * scope). An organisation it does not list grants nowhere. Unset: a rule's
   * organisation grants on every scope, as a role does.
   */
  readonly scopes?: Readonly<Record<string, readonly PolicyScopeId[]>>;
}

/** `createSecurityApi`'s `authenticate` and `authorize`, to spread into its options. */
export interface SecurityApiAuth {
  /** The request's better-auth user as the operator, or `null` without a session (the API answers `401`). */
  readonly authenticate: SecurityApiOptions["authenticate"];
  /** Whether a rule grants the operator the permission on the scope. */
  readonly authorize: NonNullable<SecurityApiOptions["authorize"]>;
}

/**
 * bun-security's `createSecurityApi` `authenticate` and `authorize` from a
 * better-auth session, to spread into its options:
 *
 * ```ts
 * createSecurityApi({ ...authorizeSecurityApi(auth, rules, { scopes: { acme: ["group:acme"] } }), store, signing, audit });
 * ```
 *
 * The API's `authorize` is called with the operator `authenticate`
 * returned, not with the request, so the two come as a pair: `authenticate`
 * reads the session (and memberships, when a rule names an organisation) and
 * keeps it with the operator it returns; `authorize` decides from that. An
 * operator this `authenticate` did not make is refused. The operator is the
 * user (`id`, `name`) and the session's id. A rule naming no organisation
 * grants on every scope; one naming an organisation, on the scopes
 * `options.scopes` gives that organisation (every scope when unset).
 *
 * Throws bun-common's `ConfigError` for a rule allowing nothing, one naming an
 * organisation without the organization plugin, or a scope list that is not
 * a list of strings.
 */
export function authorizeSecurityApi(
  auth: AuthorizeAuth,
  rules: readonly AuthRule<SecurityApiPermission>[],
  options: AuthorizeSecurityApiOptions = {},
): SecurityApiAuth {
  checkRules("authorizeSecurityApi", auth, rules);
  const { scopes } = options;
  if (scopes !== undefined) {
    for (const [organization, list] of Object.entries(scopes)) {
      if (
        !Array.isArray(list) ||
        list.some((scope) => typeof scope !== "string" || scope === "")
      ) {
        throw new ConfigError(
          "authorizeSecurityApi(): scopes maps an organization id or slug to a list of scopes",
          { organization },
        );
      }
    }
  }
  const memberships = needsMemberships(rules);
  const subjects = new WeakMap<object, AuthSubject>();

  /** Whether a membership's organisation grants on `scope`. */
  const onScope = (
    membership: AuthSubject["memberships"][number],
    scope: PolicyScopeId,
  ): boolean => {
    if (scopes === undefined) {
      return true;
    }
    const mapped = [
      ...(scopes[membership.organizationId] ?? []),
      ...(membership.slug === null ? [] : (scopes[membership.slug] ?? [])),
    ];
    return mapped.includes("global") || mapped.includes(scope);
  };

  return {
    authenticate: async (req) => {
      const subject = await resolveSubject(auth, req, memberships);
      if (!subject) {
        return null;
      }
      const operator = {
        id: subject.userId,
        name: subject.name,
        sessionId: subject.sessionId,
      };
      subjects.set(operator, subject);
      return operator;
    },
    authorize: (operator, permission, target) => {
      const subject = subjects.get(operator);
      if (!subject) {
        return false;
      }
      return rules.some((rule) => {
        if (!allows(rule, permission)) {
          return false;
        }
        const through = ruleApplies(rule, subject);
        if (through === null) {
          return false;
        }
        return (
          rule.organization === undefined ||
          through.some((membership) => onScope(membership, target.scope))
        );
      });
    },
  };
}
