/**
 * The session on the request: looked up once per request with
 * better-auth's in-process `getSession`, set on `req.session` and
 * `req.user`, and kept by the native `Request`, so every later reader gets it
 * for free.
 */
import type {
  BunRequest,
  BunResponse,
  NextFunction,
  RouterHandler,
} from "@bunnery/common";
import { bunRequestOf } from "@bunnery/common/lib/callerRequest";
import { readError } from "@bunnery/contract/lib/readError";
import { ConfigError } from "@bunnery/common/lib/errors";
import { assertAuthInstance } from "./options";
import { readStrings } from "./read";
import type { AuthInstance, AuthSession, RequireSessionOptions } from "./types";

/** Resolved sessions (`null`: none), by the native request. */
const SESSIONS = new WeakMap<Request, AuthSession | null>();

/** Lookups in flight, by the native request, so two readers share one. */
const PENDING = new WeakMap<Request, Promise<AuthSession | null>>();

/** Whether `value` is a `{ session, user }` pair. */
function isSession(value: unknown): value is AuthSession {
  return (
    typeof value === "object" &&
    value !== null &&
    "session" in value &&
    typeof value.session === "object" &&
    value.session !== null &&
    "user" in value &&
    typeof value.user === "object" &&
    value.user !== null
  );
}

/**
 * The request's session, looked up at most once: set on `req.session` and
 * `req.user` (or `null`) and kept for {@link getAuthSession}.
 */
export async function resolveSession(
  auth: AuthInstance,
  req: BunRequest,
): Promise<AuthSession | null> {
  const request = req.request;
  if (SESSIONS.has(request)) {
    return SESSIONS.get(request) ?? null;
  }
  let pending = PENDING.get(request);
  if (pending === undefined) {
    pending = auth.api
      .getSession({ headers: request.headers })
      .then((found) => (isSession(found) ? found : null));
    PENDING.set(request, pending);
  }
  try {
    const session = await pending;
    SESSIONS.set(request, session);
    Object.assign(req, {
      session: session?.session ?? null,
      user: session?.user ?? null,
    });
    return session;
  } finally {
    PENDING.delete(request);
  }
}

/**
 * Middleware that looks up the request's session with better-auth
 * (`auth.api.getSession`, in process) and sets `req.session` and `req.user`,
 * each `null` without one. It never refuses a request: {@link requireSession}
 * does. The lookup happens once per request, however many of these and of
 * `requireSession` run; {@link getAuthSession} reads it again.
 *
 * ```ts
 * app.use(sessionMiddleware(auth));
 * app.get("/", (req: AuthRequest<typeof auth>, res) => res.json({ signedIn: req.user !== null }));
 * ```
 *
 * A failed lookup (the database is down) goes to the error handlers.
 */
export function sessionMiddleware(auth: AuthInstance): RouterHandler {
  assertAuthInstance(auth, "sessionMiddleware()");
  return async (req: BunRequest, _res: BunResponse, next: NextFunction) => {
    try {
      await resolveSession(auth, req);
    } catch (error) {
      next(readError(error));
      return;
    }
    next();
  };
}

/**
 * Why a request's session does not pass {@link requireSession}'s checks: the
 * status, code, title and detail its refusal carries. Shared with @bunnery/nest's
 * `AuthGuard`, which raises the same refusals as Nest exceptions.
 */
export interface SessionRefusal {
  /** `401` without a session, `403` without a role or the organization. */
  readonly status: 401 | 403;
  /** `UNAUTHORIZED` or `FORBIDDEN`. */
  readonly code: "UNAUTHORIZED" | "FORBIDDEN";
  /** The status's title. */
  readonly title: "Unauthorized" | "Forbidden";
  /** What was missing, without naming the role or organization. */
  readonly detail: string;
}

/**
 * The refusal {@link requireSession} answers for `session` under `options`,
 * or `undefined` when it passes: no session is `401`; a user with none of
 * `roles` (better-auth admin's `user.role`, one or several separated by
 * commas), or a session without the `organization` active, is `403`. The
 * options are not checked here; `requireSession` checks them at creation.
 */
export function sessionRefusal(
  session: AuthSession | null,
  options?: RequireSessionOptions,
): SessionRefusal | undefined {
  if (session === null) {
    return {
      status: 401,
      code: "UNAUTHORIZED",
      title: "Unauthorized",
      detail: "A session is required.",
    };
  }
  const roles = options?.roles;
  if (roles !== undefined) {
    const held = rolesOf(session.user);
    if (!roles.some((role) => held.includes(role))) {
      return {
        status: 403,
        code: "FORBIDDEN",
        title: "Forbidden",
        detail: "The signed-in user does not have a role this route requires.",
      };
    }
  }
  const organization = options?.organization;
  if (organization !== undefined) {
    const active =
      "activeOrganizationId" in session.session
        ? session.session.activeOrganizationId
        : undefined;
    const allowed =
      organization === true
        ? typeof active === "string" && active !== ""
        : active === organization;
    if (!allowed) {
      return {
        status: 403,
        code: "FORBIDDEN",
        title: "Forbidden",
        detail:
          "The session does not have the organization this route requires active.",
      };
    }
  }
  return undefined;
}

/** The Problem Details body of a {@link SessionRefusal}, as {@link requireSession} answers it. */
export interface SessionProblem {
  /** `urn:bun-auth:error:UNAUTHORIZED` or `urn:bun-auth:error:FORBIDDEN`. */
  readonly type: `urn:bun-auth:error:${SessionRefusal["code"]}`;
  /** The status's title. */
  readonly title: SessionRefusal["title"];
  /** `401` or `403`. */
  readonly status: SessionRefusal["status"];
  /** `UNAUTHORIZED` or `FORBIDDEN`. */
  readonly code: SessionRefusal["code"];
  /** What was missing. */
  readonly detail: string;
}

/**
 * The body {@link requireSession} answers `refusal` with, sent as
 * `application/problem+json`. Shared with @bunnery/nest's `AuthGuard`, whose
 * `refusals: "problem"` answers the same body.
 */
export function sessionProblem(refusal: SessionRefusal): SessionProblem {
  const { status, code, title, detail } = refusal;
  return { type: `urn:bun-auth:error:${code}`, title, status, code, detail };
}

/** Sends a problem+json refusal in @bunnery/common's error style. */
function refuse(res: BunResponse, refusal: SessionRefusal): void {
  if (res.headersSent) return;
  res.status(refusal.status);
  res.setHeader("Content-Type", "application/problem+json");
  res.setHeader("Cache-Control", "no-store");
  res.send(JSON.stringify(sessionProblem(refusal)));
}

/** The roles in better-auth admin's `user.role`: one, or several separated by commas. */
function rolesOf(user: object): string[] {
  const role = "role" in user ? user.role : undefined;
  if (typeof role === "string") {
    return role
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part !== "");
  }
  return readStrings(role);
}

/** Checks {@link RequireSessionOptions}, throwing @bunnery/common's `ConfigError`. */
function checkRequireOptions(options: RequireSessionOptions | undefined): void {
  if (options === undefined) return;
  const { roles, organization } = options;
  if (
    roles !== undefined &&
    (!Array.isArray(roles) ||
      roles.length === 0 ||
      roles.some((role) => typeof role !== "string" || role === ""))
  ) {
    throw new ConfigError(
      "requireSession(): roles must be a non-empty list of role names",
      { roles },
    );
  }
  if (
    organization !== undefined &&
    organization !== true &&
    (typeof organization !== "string" || organization === "")
  ) {
    throw new ConfigError(
      "requireSession(): organization must be an organization id or true",
      { organization },
    );
  }
}

/**
 * Middleware that lets a request through only with a session, looked up as
 * {@link sessionMiddleware} does (and set on `req.session` and `req.user`):
 *
 * - no session: `401`, `application/problem+json`
 *   (`urn:bun-auth:error:UNAUTHORIZED`);
 * - `roles` given and the user has none of them (`user.role`, the admin
 *   plugin's): `403` (`urn:bun-auth:error:FORBIDDEN`);
 * - `organization` given and the session does not have it active
 *   (`session.activeOrganizationId`, the organization plugin's): `403`.
 *
 * ```ts
 * app.get("/admin", requireSession(auth, { roles: ["admin"] }), (req: AuthRequest<typeof auth>, res) => {
 *   res.json({ id: req.user?.id });
 * });
 * ```
 *
 * @throws ConfigError (@bunnery/common's) at creation, for an invalid option.
 */
export function requireSession(
  auth: AuthInstance,
  options?: RequireSessionOptions,
): RouterHandler {
  assertAuthInstance(auth, "requireSession()");
  checkRequireOptions(options);
  const checks: RequireSessionOptions = {
    roles: options?.roles,
    organization: options?.organization,
  };
  return async (req: BunRequest, res: BunResponse, next: NextFunction) => {
    let session: AuthSession | null;
    try {
      session = await resolveSession(auth, req);
    } catch (error) {
      next(readError(error));
      return;
    }
    const refusal = sessionRefusal(session, checks);
    if (refusal !== undefined) {
      refuse(res, refusal);
      return;
    }
    next();
  };
}

/**
 * The session {@link sessionMiddleware} or {@link requireSession} looked up
 * for this request, typed from the app's auth instance: `{ session, user }`,
 * or `null` when the request has none. Reads it again without a lookup.
 *
 * ```ts
 * const found = getAuthSession<typeof auth>(req);
 * ```
 *
 * `req` is the `BunRequest`, its native `Request`, or the `Request` an app
 * passed to a socket-free `router.fetch(request)`, which serves a copy of it:
 * after that call answered or threw, the session the request resolved (found
 * with @bunnery/common's `bunRequestOf()`, as long as the app holds that
 * `Request`).
 *
 * @throws TypeError when neither ran on this request: a request with no
 * lookup is not the same as one without a session.
 */
export function getAuthSession<A extends AuthInstance = AuthInstance>(
  req: BunRequest | Request,
): AuthSession<A> | null {
  const request = nativeOf(req);
  if (!SESSIONS.has(request)) {
    throw new TypeError(
      "getAuthSession(): no session was looked up for this request; " +
        "run sessionMiddleware(auth) or requireSession(auth) ahead of it",
    );
  }
  return SESSIONS.get(request) ?? null;
}

/**
 * The native request `req` names: a `BunRequest`'s own (`req.request`), the
 * copy a socket-free `fetch(request)` served for the caller's `Request`
 * ({@link bunRequestOf}), or the `Request` itself (a served one, `req.request`
 * passed back, or a request-like that `fetch()` serves as passed).
 */
function nativeOf(req: BunRequest | Request): Request {
  if (req instanceof Request) {
    return bunRequestOf(req)?.request ?? req;
  }
  // A request-like of another realm is not a `Request` here and has no
  // `request` of its own: `fetch()` served it as passed, so it is the key.
  return carriesRequest(req) ? req.request : req;
}

/**
 * Whether `req` carries its native request; a request-like of another realm
 * does not, and is the key itself.
 */
function carriesRequest(req: BunRequest | Request): req is BunRequest {
  return "request" in req && typeof req.request === "object";
}
