/**
 * `@bunnery/auth/authorize/security`: @bunnery/security's
 * `createSecurityApi` `authenticate` and `authorize`, from a better-auth
 * session. Types only from @bunnery/security (an optional peer this entry needs);
 * nothing of it is loaded at run time.
 */
import type {
  OperatorNamesLookup,
  SecurityApiOptions,
} from "@bunnery/security/control";
import type {
  PolicyScopeId,
  SecurityApiPermission,
} from "@bunnery/security/control/contract";
import type { AuthorizeAuth, AuthRule, AuthSubject } from "../rules";
import { ConfigError } from "@bunnery/common/lib/errors";
import { namesOfUsers } from "../../security/names";
import { realActorOf } from "../../security/realActor";
import {
  allows,
  checkRules,
  needsMemberships,
  resolveSubjectSession,
  ruleApplies,
} from "../rules";

/** Options for {@link authorizeSecurityApi}. */
export interface AuthorizeSecurityApiOptions {
  /**
   * Where an organisation's grants apply, by organisation id or slug: the
   * @bunnery/security scopes (`global`, `group:<id>`, `service:<id>`) a rule naming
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
  /**
   * Other operators' display names, from better-auth's users by the rule
   * `authenticate` names the caller with (their name, else their e-mail
   * address), in one query per lookup. Rules that list permissions grant
   * `operators:read` for the UI to ask.
   */
  readonly operatorNames: OperatorNamesLookup;
}

/**
 * @bunnery/security's `createSecurityApi` `authenticate` and `authorize` from a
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
 * user (`id`, `name`) and the session's id, with the impersonating admin as
 * its `realActor` on an impersonation session (as `authOperator` records
 * it), and `operatorNames` names other
 * operators from better-auth's users the same way. A rule naming no organisation
 * grants on every scope; one naming an organisation, on the scopes
 * `options.scopes` gives that organisation (every scope when unset).
 *
 * Throws @bunnery/common's `ConfigError` for a rule allowing nothing, one naming an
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

  /** A user's display name: their name, else their e-mail address. */
  const nameOf = (user: object): string | undefined => {
    if ("name" in user && typeof user.name === "string" && user.name !== "") {
      return user.name;
    }
    if (
      "email" in user &&
      typeof user.email === "string" &&
      user.email !== ""
    ) {
      return user.email;
    }
    return undefined;
  };

  return {
    operatorNames: async (ids) =>
      await namesOfUsers(auth.$context, ids, nameOf),
    authenticate: async (req) => {
      const resolved = await resolveSubjectSession(auth, req, memberships);
      if (!resolved) {
        return null;
      }
      const { subject } = resolved;
      // As authOperator does: the admin acting through an impersonation
      // session is recorded, and refused a decision on their own proposal.
      const realActor = await realActorOf(
        auth.$context,
        resolved.impersonatedBy,
        nameOf,
      );
      const operator = {
        id: subject.userId,
        name: subject.name,
        sessionId: subject.sessionId,
        ...(realActor === undefined ? {} : { realActor }),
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
