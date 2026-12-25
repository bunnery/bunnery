/**
 * `authOperator`: @bunnery/security's control plane authenticated by
 * the better-auth session.
 */
import type { BunRequest } from "@bunnery/common";
import { assertAuthInstance } from "../options";
import { resolveSession } from "../session";
import type { AuthInstance, AuthSession } from "../types";
import { namesOfUsers } from "./names";

/**
 * Who is calling, as @bunnery/security's control plane reads it: the shape of its
 * `Operator`, so the function {@link authOperator} returns is
 * `createSecurityApi`'s `authenticate` as it is.
 */
export interface AuthOperator {
  /** The better-auth user's id. */
  readonly id: string;
  /** The display name: {@link AuthOperatorOptions.name}'s, else the user's name, else their e-mail address. */
  readonly name?: string;
  /** The better-auth session's id (an id, never the session token), recorded in @bunnery/security's audit entries. */
  readonly sessionId?: string;
  /**
   * The admin impersonating the user, on a session the admin plugin's
   * `impersonate-user` made (`impersonatedBy`): their user id, and their
   * display name by the same rule as `name` (left out when the user is not
   * found). @bunnery/security records it on the audit and approvals, and refuses a
   * decision it shares with the proposal. Absent on an ordinary session. A
   * chained impersonation (an admin impersonating another admin, then a
   * user) names only the last admin.
   */
  readonly realActor?: {
    /** The impersonating admin's user id. */
    readonly id: string;
    /** Their display name. */
    readonly name?: string;
  };
}

/** Options for {@link authOperator}. */
export interface AuthOperatorOptions<A extends AuthInstance = AuthInstance> {
  /**
   * The operator's display name, from the session's user. Default: the
   * user's `name`, else their `email`; an empty string leaves it out. On an
   * impersonation session it names the impersonating admin's `realActor`
   * too, from the admin's user.
   */
  readonly name?: (user: AuthSession<A>["user"]) => string | undefined;
}

/** The fields `authOperator` reads of a better-auth user and session. */
interface Named {
  /** The id. */
  readonly id?: unknown;
  /** The user's name. */
  readonly name?: unknown;
  /** The user's e-mail address. */
  readonly email?: unknown;
  /** The admin impersonating the session's user (the admin plugin's session field). */
  readonly impersonatedBy?: unknown;
}

/** What `authOperator` reads of better-auth's resolved context: the user lookup. */
interface UserLookup {
  /** better-auth's internal adapter. */
  readonly internalAdapter?: {
    /** A user by id, or `null`. */
    readonly findUserById?: (id: string) => Promise<unknown>;
  };
}

/** The default display name: the user's name, else their e-mail address. */
function defaultName(user: Named): string | undefined {
  if (typeof user.name === "string" && user.name !== "") return user.name;
  if (typeof user.email === "string" && user.email !== "") return user.email;
  return undefined;
}

/**
 * `createSecurityApi`'s `authenticate` from the better-auth session: the
 * session's user is the operator (`id` the user id, `sessionId` the session
 * id, never its token), and a request without a session is `null` (the API
 * answers it `401`). The session is looked up once per request, shared with
 * @bunnery/auth's middleware and `sessionStepUp`.
 *
 * ```ts
 * createSecurityApi({ store, authenticate: authOperator(auth), owners: [adminUserId], stepUp: sessionStepUp(auth, { maxAge: "10m", challenge }) });
 * ```
 */
export function authOperator<A extends AuthInstance>(
  auth: A,
  options: AuthOperatorOptions<A> = {},
): (req: BunRequest) => Promise<AuthOperator | null> {
  assertAuthInstance(auth, "authOperator()");
  if (options.name !== undefined && typeof options.name !== "function") {
    throw new TypeError(
      "authOperator(): name must be a function of the session's user",
    );
  }
  return async (req) => {
    const found = await resolveSession(auth, req);
    if (found === null) return null;
    const user = found.user as Named;
    const session = found.session as Named;
    if (typeof user.id !== "string" || user.id === "") return null;
    const nameOf = (named: Named): string | undefined => {
      const name =
        options.name === undefined ? defaultName(named) : options.name(named);
      return typeof name === "string" && name !== "" ? name : undefined;
    };
    const name = nameOf(user);
    const by = session.impersonatedBy;
    let realActor: AuthOperator["realActor"];
    if (typeof by === "string" && by !== "") {
      // Only on an impersonation session: an ordinary request costs nothing more.
      const context = (await auth.$context) as unknown as UserLookup;
      const admin = (await context.internalAdapter?.findUserById?.(by)) as
        Named | null | undefined;
      const adminName =
        admin === null || admin === undefined ? undefined : nameOf(admin);
      realActor = {
        id: by,
        ...(adminName === undefined ? {} : { name: adminName }),
      };
    }
    return {
      id: user.id,
      ...(name === undefined ? {} : { name }),
      ...(typeof session.id === "string" && session.id !== ""
        ? { sessionId: session.id }
        : {}),
      ...(realActor === undefined ? {} : { realActor }),
    };
  };
}

/**
 * `createSecurityApi`'s `operatorNames` from better-auth's users: each id
 * asked is a user id, named by the same rule as {@link authOperator} (the
 * `name` option, else the user's name, else their e-mail address), so pass
 * both the same options. One query of better-auth's adapter per lookup
 * (`id in ids`); an id with no user, or no name, is left out, and the UI
 * shows it by id.
 *
 * ```ts
 * createSecurityApi({ store, authenticate: authOperator(auth), operatorNames: authOperatorNames(auth), owners: [adminUserId], … });
 * ```
 */
export function authOperatorNames<A extends AuthInstance>(
  auth: A,
  options: AuthOperatorOptions<A> = {},
): (ids: readonly string[]) => Promise<Record<string, string>> {
  assertAuthInstance(auth, "authOperatorNames()");
  if (options.name !== undefined && typeof options.name !== "function") {
    throw new TypeError(
      "authOperatorNames(): name must be a function of the session's user",
    );
  }
  const custom = options.name;
  const nameOf = (user: Named): string | undefined =>
    custom === undefined ? defaultName(user) : custom(user);
  return async (ids) => await namesOfUsers(auth.$context, ids, nameOf);
}
