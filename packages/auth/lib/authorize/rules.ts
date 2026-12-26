/**
 * What every `./authorize` helper shares: the rules, who the session's user is (their roles and organisation
 * memberships), and whether a rule grants them a permission.
 *
 * - **Roles** are better-auth's admin plugin's `user.role`: one role, or
 *   several separated by commas.
 * - **Memberships** are the organization plugin's `member` rows (every
 *   organisation the user belongs to, not only the active one), each with its
 *   organisation's id and slug and the member's roles (also comma-separated).
 *   They are read only when a rule names an organisation, through better-auth's
 *   own adapter (`auth.$context`).
 *
 * A rule grants its `allow` list to whoever matches all it names: `roles`
 * (one of them), `organization` (a membership in it, with one of its `roles`
 * when given). A rule naming neither grants to every signed-in user.
 */
import type { BunRequest } from "@bunnery/common";
import type { BetterAuthOptions } from "better-auth";
import type { Where } from "better-auth/adapters";
import { ConfigError } from "@bunnery/common/lib/errors";
import { isArray } from "@bunnery/common/lib/utils/native";
import { hasPlugin } from "../plugins";

/** Every permission: matches any name in a rule's `allow`. */
export type AnyPermission = "*";

/**
 * One grant: the permissions in `allow`, to the users it names.
 *
 * ```ts
 * { allow: ["queues.read", "jobs.read"], roles: ["support"] }
 * { allow: ["*"], organization: { slug: "acme", roles: ["owner"] } }
 * ```
 */
export interface AuthRule<P extends string = string> {
  /** The permissions granted, by name, or `"*"` for every one. */
  readonly allow: readonly (P | AnyPermission)[];
  /**
   * Better-auth roles (the admin plugin's `user.role`), of which the user
   * must hold one. Unset: any role.
   */
  readonly roles?: readonly string[];
  /**
   * An organisation (the organization plugin) the user must be a member of:
   * by `id` or `slug` (unset: any organisation), with one of the member
   * `roles` when given. Unset: no membership needed.
   */
  readonly organization?: AuthRuleOrganization;
}

/** The organisation part of an {@link AuthRule}. */
export interface AuthRuleOrganization {
  /** The organisation's id. */
  readonly id?: string;
  /** The organisation's slug. */
  readonly slug?: string;
  /** Member roles (`member.role`), of which the user must hold one there. Unset: any. */
  readonly roles?: readonly string[];
}

/**
 * Rules from a map of role to permissions: one rule per role. With
 * `organization`, the roles are member roles in that organisation (or in any,
 * when it names none); without, they are better-auth roles.
 *
 * ```ts
 * roleRules({ admin: ["*"], support: ["queues.read", "jobs.read"] });
 * roleRules({ owner: ["*"], member: ["queues.read"] }, { organization: { slug: "acme" } });
 * ```
 */
export function roleRules<P extends string>(
  grants: Readonly<Record<string, readonly (P | AnyPermission)[]>>,
  options: { readonly organization?: Omit<AuthRuleOrganization, "roles"> } = {},
): AuthRule<Exclude<P, AnyPermission>>[] {
  // `"*"` is taken out of the inferred names: TypeScript compares `AuthRule`s
  // by their names alone (as covariant in `P`), so `AuthRule<"*">` would not
  // be assignable to a list of `AuthRule<"jobs.read" | …>`, though `"*"` is
  // always allowed there. A grant of `["*"]` alone is `AuthRule<never>`.
  return Object.entries(grants).map(([role, allow]) => {
    if (!allow.every(isGrant)) {
      throw new ConfigError(
        `roleRules(): the permissions of the role "${role}" must be strings`,
        { role },
      );
    }
    return options.organization === undefined
      ? { allow, roles: [role] }
      : { allow, organization: { ...options.organization, roles: [role] } };
  });
}

/**
 * Whether a granted permission is a name: every name is `"*"` or one of the
 * others, which is what lets a grant list type its names without `"*"`.
 */
function isGrant<P extends string>(
  permission: P | AnyPermission,
): permission is Exclude<P, AnyPermission> | AnyPermission {
  return typeof permission === "string";
}

/**
 * What the `./authorize` helpers read of a `betterAuth({...})` instance: the
 * value `betterAuth()` returns satisfies it. They call `api.getSession`, read
 * `options`, and, when a rule names an organisation, read `member` and
 * `organization` rows through `$context`'s adapter. Nothing is written.
 */
export interface AuthorizeAuth {
  /** better-auth's in-process API; only `getSession` is called. */
  api: {
    /** The session the request's cookies (or bearer token) carry, or `null`. */
    getSession: (context: { headers: Headers }) => Promise<object | null>;
  };
  /** The options the instance was made with: which plugins it has. */
  options: BetterAuthOptions;
  /** The resolved context: its adapter reads memberships. */
  $context: Promise<{
    /** better-auth's database adapter. */
    adapter: {
      /** Reads rows of a model. */
      findMany: <T>(data: {
        model: string;
        where?: Where[];
        limit?: number;
      }) => Promise<T[]>;
    };
  }>;
}

/** One of the user's organisation memberships. */
export interface AuthMembership {
  /** The organisation's id. */
  readonly organizationId: string;
  /** The organisation's slug, when it has one. */
  readonly slug: string | null;
  /** The member's roles there. */
  readonly roles: readonly string[];
}

/** Who a request's session belongs to, as the rules see them. */
export interface AuthSubject {
  /** The user's id. */
  readonly userId: string;
  /** Their display name: `user.name`, else their email, else their id. */
  readonly name: string;
  /** The session's id (an id, never the token). */
  readonly sessionId: string;
  /** Their better-auth roles (`user.role`). */
  readonly roles: readonly string[];
  /** Their organisation memberships; empty when no rule names an organisation. */
  readonly memberships: readonly AuthMembership[];
}

/** A comma-separated role list as its roles (none when it is not text). */
function readRoles(value: unknown): string[] {
  return typeof value === "string"
    ? value
        .split(",")
        .map((role) => role.trim())
        .filter((role) => role !== "")
    : [];
}

/** A string field of a record, or `undefined`. */
function text(record: object, key: string): string | undefined {
  return readText(Object.getOwnPropertyDescriptor(record, key)?.value);
}

/** `value` when it is a string, else `undefined`. */
function readText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** Whether a value is a non-null object. */
function isRecord(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

/**
 * Checks rules when a helper is built: a rule must grant something, and a
 * rule naming an organisation needs the organization plugin. Throws
 * @bunnery/common's `ConfigError`.
 */
export function checkRules(
  helper: string,
  auth: AuthorizeAuth,
  rules: readonly AuthRule[],
): void {
  if (!isArray(rules)) {
    throw new ConfigError(`${helper}(): rules must be a list`, { rules });
  }
  for (const rule of rules) {
    const allow: readonly string[] = isArray(rule.allow) ? rule.allow : [];
    if (allow.length === 0) {
      throw new ConfigError(
        `${helper}(): every rule must allow at least one permission`,
        { rule },
      );
    }
  }
  const named = rules.some((rule) => rule.organization !== undefined);
  const plugin = hasPlugin(auth, "organization");
  if (named && !plugin) {
    throw new ConfigError(
      `${helper}(): a rule names an organization, but the auth instance has no organization plugin`,
    );
  }
}

/**
 * The subject of a request's session, or `null` when it has none.
 * Memberships are read only when `withMemberships`.
 */
export async function resolveSubject(
  auth: AuthorizeAuth,
  req: BunRequest,
  withMemberships: boolean,
): Promise<AuthSubject | null> {
  return (
    (await resolveSubjectSession(auth, req, withMemberships))?.subject ?? null
  );
}

/**
 * {@link resolveSubject}'s subject, with the admin the session's
 * `impersonatedBy` names (the admin plugin's field), for the control plane's
 * real actor.
 */
export async function resolveSubjectSession(
  auth: AuthorizeAuth,
  req: BunRequest,
  withMemberships: boolean,
): Promise<{
  readonly subject: AuthSubject;
  readonly impersonatedBy: string | undefined;
} | null> {
  const found = await auth.api.getSession({ headers: req.headersObj });
  if (found === null) {
    return null;
  }
  const user = "user" in found ? found.user : undefined;
  const session = "session" in found ? found.session : undefined;
  if (!isRecord(user) || !isRecord(session)) {
    return null;
  }
  const userId = text(user, "id");
  const sessionId = text(session, "id");
  if (!userId || !sessionId) {
    return null;
  }
  return {
    subject: {
      userId,
      name: text(user, "name") || text(user, "email") || userId,
      sessionId,
      roles: readRoles(Object.getOwnPropertyDescriptor(user, "role")?.value),
      memberships: withMemberships ? await membershipsOf(auth, userId) : [],
    },
    impersonatedBy: text(session, "impersonatedBy") || undefined,
  };
}

/** Every organisation the user is a member of, with their roles there. */
async function membershipsOf(
  auth: AuthorizeAuth,
  userId: string,
): Promise<AuthMembership[]> {
  const { adapter } = await auth.$context;
  const members = await adapter.findMany<object>({
    model: "member",
    where: [{ field: "userId", value: userId }],
  });
  const ids = [
    ...new Set(
      members
        .map((member) => text(member, "organizationId"))
        .filter((id) => id !== undefined),
    ),
  ];
  const organizations =
    ids.length === 0
      ? []
      : await adapter.findMany<object>({
          model: "organization",
          where: [{ field: "id", operator: "in", value: ids }],
        });
  const slugs = new Map(
    organizations.map((organization) => [
      text(organization, "id"),
      text(organization, "slug") ?? null,
    ]),
  );
  return members.flatMap((member) => {
    const organizationId = text(member, "organizationId");
    return organizationId === undefined
      ? []
      : [
          {
            organizationId,
            slug: slugs.get(organizationId) ?? null,
            roles: readRoles(
              Object.getOwnPropertyDescriptor(member, "role")?.value,
            ),
          },
        ];
  });
}

/** Whether a membership is in the organisation a rule names, with a role it asks for. */
function membershipMatches(
  membership: AuthMembership,
  wanted: AuthRuleOrganization,
): boolean {
  return (
    (wanted.id === undefined || membership.organizationId === wanted.id) &&
    (wanted.slug === undefined || membership.slug === wanted.slug) &&
    (wanted.roles === undefined ||
      wanted.roles.some((role) => membership.roles.includes(role)))
  );
}

/**
 * The memberships through which a rule applies to `subject`: `null` when it
 * does not apply; an empty list when it applies without naming an
 * organisation; otherwise the matching memberships.
 */
export function ruleApplies(
  rule: AuthRule,
  subject: AuthSubject,
): readonly AuthMembership[] | null {
  if (
    rule.roles !== undefined &&
    !rule.roles.some((role) => subject.roles.includes(role))
  ) {
    return null;
  }
  if (rule.organization === undefined) {
    return [];
  }
  const wanted = rule.organization;
  const through = subject.memberships.filter((membership) =>
    membershipMatches(membership, wanted),
  );
  return through.length > 0 ? through : null;
}

/** Whether a rule's `allow` covers `permission`. */
export function allows(rule: AuthRule, permission: string): boolean {
  return rule.allow.includes("*") || rule.allow.includes(permission);
}

/** Whether any rule applying to `subject` grants `permission`. */
export function grants(
  rules: readonly AuthRule[],
  subject: AuthSubject,
  permission: string,
): boolean {
  return rules.some(
    (rule) => allows(rule, permission) && ruleApplies(rule, subject) !== null,
  );
}

/** Whether any rule names an organisation, so memberships must be read. */
export function needsMemberships(rules: readonly AuthRule[]): boolean {
  return rules.some((rule) => rule.organization !== undefined);
}
