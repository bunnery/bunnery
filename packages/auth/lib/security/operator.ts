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

/** The default display name: the user's name, else their e-mail address. */
function defaultName(user: object): string | undefined {
  if ("name" in user && typeof user.name === "string" && user.name !== "") {
    return user.name;
  }
  if ("email" in user && typeof user.email === "string" && user.email !== "") {
    return user.email;
  }
  return undefined;
}

/** A string field of `record`, or `undefined` when it is absent or not a string. */
function textField(record: object, field: string): string | undefined {
  return field in record
    ? readText(Object.getOwnPropertyDescriptor(record, field)?.value)
    : undefined;
}

/** `value` when it is a string. */
function readText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * Whether a user row of better-auth's adapter is a user of the app's
 * instance `A`: a record with a string `id`, as every better-auth user is.
 * The row is the user model's, which the instance's session types.
 */
function isUserOf<A extends AuthInstance>(
  row: object,
): row is AuthSession<A>["user"] {
  return textField(row, "id") !== undefined;
}

/** The user `findUserById` answered, when it is a record. */
function readUser(value: unknown): object | undefined {
  return typeof value === "object" && value !== null ? value : undefined;
}

/**
 * The admin `by` names, through better-auth's resolved context's internal
 * adapter (`findUserById`); `undefined` when the context has none or no
 * user has that id.
 */
async function findAdmin<TContext>(
  context: Promise<TContext>,
  by: string,
): Promise<object | undefined> {
  const resolved = await context;
  const internal =
    typeof resolved === "object" &&
    resolved !== null &&
    "internalAdapter" in resolved
      ? resolved.internalAdapter
      : undefined;
  const find =
    typeof internal === "object" &&
    internal !== null &&
    "findUserById" in internal
      ? internal.findUserById
      : undefined;
  if (typeof find !== "function") return undefined;
  return readUser(await Reflect.apply(find, internal, [by]));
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
    const user: AuthSession<A>["user"] = found.user;
    const id = textField(user, "id");
    if (id === undefined || id === "") return null;
    const nameOf = (named: object): string | undefined => {
      const name =
        options.name === undefined
          ? defaultName(named)
          : isUserOf<A>(named)
            ? options.name(named)
            : undefined;
      return typeof name === "string" && name !== "" ? name : undefined;
    };
    const name = nameOf(user);
    const by = textField(found.session, "impersonatedBy");
    const sessionId = textField(found.session, "id");
    let realActor: AuthOperator["realActor"];
    if (typeof by === "string" && by !== "") {
      // Only on an impersonation session: an ordinary request costs nothing more.
      const admin = await findAdmin(auth.$context, by);
      const adminName = admin === undefined ? undefined : nameOf(admin);
      realActor = {
        id: by,
        ...(adminName === undefined ? {} : { name: adminName }),
      };
    }
    return {
      id,
      ...(name === undefined ? {} : { name }),
      ...(sessionId !== undefined && sessionId !== "" ? { sessionId } : {}),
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
  const nameOf = (user: object): string | undefined =>
    custom === undefined
      ? defaultName(user)
      : isUserOf<A>(user)
        ? custom(user)
        : undefined;
  return async (ids) => await namesOfUsers(auth.$context, ids, nameOf);
}
