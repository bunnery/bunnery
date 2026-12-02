/**
 * `authOperator` (plan §8.1): bun-security's control plane authenticated by
 * the better-auth session.
 */
import type { BunRequest } from "@kingsleyweb/bun-common";
import { assertAuthInstance } from "../options";
import { resolveSession } from "../session";
import type { AuthInstance, AuthSession } from "../types";

/**
 * Who is calling, as bun-security's control plane reads it: the shape of its
 * `Operator`, so the function {@link authOperator} returns is
 * `createSecurityApi`'s `authenticate` as it is.
 */
export interface AuthOperator {
  /** The better-auth user's id. */
  readonly id: string;
  /** The display name: {@link AuthOperatorOptions.name}'s, else the user's name, else their e-mail address. */
  readonly name?: string;
  /** The better-auth session's id (an id, never the session token), recorded in bun-security's audit entries. */
  readonly sessionId?: string;
}

/** Options for {@link authOperator}. */
export interface AuthOperatorOptions<A extends AuthInstance = AuthInstance> {
  /**
   * The operator's display name, from the session's user. Default: the
   * user's `name`, else their `email`; an empty string leaves it out.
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
 * bun-auth's middleware and `sessionStepUp`.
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
    const name =
      options.name === undefined ? defaultName(user) : options.name(found.user);
    return {
      id: user.id,
      ...(typeof name === "string" && name !== "" ? { name } : {}),
      ...(typeof session.id === "string" && session.id !== ""
        ? { sessionId: session.id }
        : {}),
    };
  };
}
