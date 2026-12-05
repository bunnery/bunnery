/**
 * `authSessions` (`docs/plans/bun-security/idle-timeout.md` §5): the hooks
 * bun-security's idle timeout needs (`createSecurityApi`'s `sessions`), from
 * the better-auth instance.
 *
 * - `end` deletes the operator's session by its id, so every page sharing the
 *   sign-in is signed out. With a request it also runs better-auth's own
 *   `/sign-out` and passes the cookies it clears on: with the cookie cache on,
 *   better-auth would otherwise keep answering the deleted session from its
 *   cookie, and a sign-in page would send the person straight back.
 * - `factors` is what the account can unlock with: a password, and an
 *   authenticator (TOTP) once it is verified.
 * - `verify` checks a password (`auth.api.verifyPassword`) and a code
 *   (`auth.api.verifyTOTP`) on the request's own session, making no new
 *   session.
 *
 * Measured on better-auth 1.7.27 (the plan's evidence, `better-auth.ts`):
 * a code verified on a signed-in session is accepted twice and its wrong
 * tries lock nothing, so bun-security counts the tries and uses each code
 * once; this module never rate-limits.
 */
import type { BunRequest, BunResponse } from "@kingsleyweb/bun-common";
import { assertAuthInstance } from "../options";
import { resolveSession } from "../session";
import type { AuthInstance, AuthSession } from "../types";
import type { AuthOperator } from "./operator";

/** A factor a locked session can be unlocked with: bun-security's `UnlockFactor`. */
type UnlockFactor = "password" | "totp";

/**
 * The hooks {@link authSessions} returns: the shape of bun-security's
 * `OperatorSessionsOptions` without `maxIdle`, so it spreads into
 * `createSecurityApi`'s `sessions` as it is.
 */
export interface AuthSessions {
  /**
   * Ends `operator`'s better-auth session (`operator.sessionId`), and, given
   * the request that found it expired, clears its cookies with better-auth's
   * `/sign-out`. A session already gone is not an error.
   */
  readonly end: (
    operator: AuthOperator,
    exchange?: {
      /** The request. */
      readonly req: BunRequest;
      /** Its response, which gets better-auth's cookie-clearing `Set-Cookie` lines. */
      readonly res: BunResponse;
    },
  ) => Promise<void>;
  /**
   * What `operator` can unlock with: `password` when the account has one,
   * `totp` when it has an authenticator that is verified and two-factor on.
   * None on a session someone else is acting through (`realActor`): only
   * the account's owner knows its password.
   */
  readonly factors: (operator: AuthOperator) => Promise<UnlockFactor[]>;
  /**
   * Whether what was given unlocks `operator`'s session: every one given is
   * right, on the request's own session of `operator`'s while better-auth
   * still stores it (never only its cookie cache), and at least one is
   * given. A code is checked only against a verified authenticator.
   */
  readonly verify: (
    req: BunRequest,
    operator: AuthOperator,
    given: {
      /** The password. */
      readonly password?: string;
      /** The authenticator's code. */
      readonly code?: string;
    },
  ) => Promise<boolean>;
}

/** A session as better-auth's internal adapter lists it. */
interface SessionRow {
  /** The session's id. */
  readonly id?: unknown;
  /** Its token, which better-auth deletes it by. */
  readonly token?: unknown;
  /** When it expires (a `Date`, or a string or number from a store). */
  readonly expiresAt?: unknown;
}

/** What `authSessions` reads of better-auth's resolved context. */
interface SessionsContext {
  /** The cookies better-auth keeps a session in. */
  readonly authCookies: Readonly<
    Record<
      "sessionToken" | "sessionData",
      { readonly name: string } | undefined
    >
  >;
  /** better-auth's adapter over its own tables. */
  readonly internalAdapter: {
    /** A user's live sessions, wherever they are stored. */
    readonly listSessions: (userId: string) => Promise<readonly SessionRow[]>;
    /** Deletes a session by its token. */
    readonly deleteSession: (token: string) => Promise<unknown>;
    /** A user by id, or `null`. */
    readonly findUserById: (id: string) => Promise<unknown>;
    /** A user's linked accounts. */
    readonly findAccounts: (userId: string) => Promise<readonly unknown[]>;
  };
  /** The database adapter, for the two-factor table. */
  readonly adapter: {
    /** One row of `model` matching `where`, or `null`. */
    readonly findOne: (query: {
      model: string;
      where: { field: string; value: string }[];
    }) => Promise<unknown>;
  };
}

/** The better-auth endpoints `authSessions` calls in process. */
interface SessionsApi {
  /** `/verify-password` on the headers' session; throws when it is wrong. */
  readonly verifyPassword?: (input: {
    body: { password: string };
    headers: Headers;
  }) => Promise<unknown>;
  /** `/two-factor/verify-totp` (the two-factor plugin's); throws when it is wrong. */
  readonly verifyTOTP?: (input: {
    body: { code: string };
    headers: Headers;
  }) => Promise<unknown>;
  /** `/sign-out`, answered as a `Response` so its cookies can be passed on. */
  readonly signOut?: (input: {
    headers: Headers;
    asResponse: true;
  }) => Promise<Response>;
}

/** Whether `error` is better-auth refusing what it was given (a `4xx`), not failing. */
function isRefusal(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const status = (error as { statusCode?: unknown }).statusCode;
  return typeof status === "number" && status >= 400 && status < 500;
}

/** Whether `name` is `base` or one of its chunks (`<base>.0`, …). */
function isCookie(name: string, base: string | undefined): boolean {
  return (
    base !== undefined &&
    (name === base ||
      (name.startsWith(`${base}.`) &&
        /^\d+$/.test(name.slice(base.length + 1))))
  );
}

/** A request's headers without its body's, for an in-process call that sends none. */
function bodilessHeaders(req: BunRequest): Headers {
  const headers = new Headers(req.request.headers);
  for (const name of ["content-length", "content-type", "transfer-encoding"])
    headers.delete(name);
  return headers;
}

/**
 * `createSecurityApi`'s `sessions` hooks from the better-auth session, for
 * bun-security's idle timeout: `end` signs an inactive operator out of the
 * app (their better-auth session deleted, and with a request its cookies
 * cleared), and `factors` and `verify` unlock a locked screen with the
 * account's password, its authenticator's code, or both. Spread it beside
 * `authOperator`, and add a ceiling if wanted:
 *
 * ```ts
 * createSecurityApi({
 *   authenticate: authOperator(auth),
 *   sessions: { ...authSessions(auth), maxIdle: "15m" },
 *   ...
 * });
 * ```
 *
 * `verify` makes no session and records no factor, so unlocking is not a
 * step-up. A code is accepted again within its 30 s window and wrong tries
 * are not limited here: bun-security counts them and uses each code once.
 * An authenticator needs better-auth's `twoFactor()` plugin.
 *
 * @throws ConfigError (bun-common's) for a value that is not a better-auth
 * instance.
 */
export function authSessions(auth: AuthInstance): AuthSessions {
  assertAuthInstance(auth, "authSessions()");
  const context = auth.$context as unknown as Promise<SessionsContext>;
  const api = auth.api as unknown as SessionsApi;
  const plugins = (auth.options.plugins ?? []) as readonly {
    readonly id?: unknown;
    readonly options?: unknown;
  }[];
  const twoFactorPlugin = plugins.find((plugin) => plugin.id === "two-factor");
  const twoFactorOptions = (twoFactorPlugin?.options ?? {}) as {
    readonly twoFactorTable?: unknown;
    readonly totpOptions?: { readonly disable?: unknown };
  };
  const totpOffered =
    twoFactorPlugin !== undefined &&
    twoFactorOptions.totpOptions?.disable !== true;
  const twoFactorTable =
    typeof twoFactorOptions.twoFactorTable === "string"
      ? twoFactorOptions.twoFactorTable
      : "twoFactor";

  /** What the account of `operator` can unlock with. */
  async function factorsOf(
    operator: AuthOperator,
  ): Promise<ReadonlySet<UnlockFactor>> {
    const found = new Set<UnlockFactor>();
    // Whoever acts through the session does not know the account's secrets.
    if (operator.realActor !== undefined) return found;
    const ctx = await context;
    const user = (await ctx.internalAdapter.findUserById(operator.id)) as {
      readonly twoFactorEnabled?: unknown;
    } | null;
    if (user === null || user === undefined) return found;
    const accounts = await ctx.internalAdapter.findAccounts(operator.id);
    if (
      accounts.some((account) => {
        const row = account as {
          readonly providerId?: unknown;
          readonly password?: unknown;
        };
        return (
          row.providerId === "credential" &&
          typeof row.password === "string" &&
          row.password !== ""
        );
      })
    ) {
      found.add("password");
    }
    if (totpOffered && user.twoFactorEnabled === true) {
      const row = (await ctx.adapter.findOne({
        model: twoFactorTable,
        where: [{ field: "userId", value: operator.id }],
      })) as { readonly verified?: unknown } | null;
      // An authenticator still being set up is not one: a right code for it
      // would finish setting it up (better-auth's verify-totp), not unlock.
      if (row !== null && row !== undefined && row.verified !== false)
        found.add("totp");
    }
    return found;
  }

  /** `operator`'s session as better-auth stores it, while it is live; `undefined` once it ended. */
  async function liveSession(
    operator: AuthOperator,
  ): Promise<SessionRow | undefined> {
    if (operator.sessionId === undefined || operator.sessionId === "")
      return undefined;
    const ctx = await context;
    const sessions = await ctx.internalAdapter.listSessions(operator.id);
    const session = sessions.find((row) => row.id === operator.sessionId);
    if (session === undefined) return undefined;
    const { expiresAt } = session;
    const ends =
      expiresAt instanceof Date
        ? expiresAt.getTime()
        : typeof expiresAt === "string" || typeof expiresAt === "number"
          ? new Date(expiresAt).getTime()
          : Number.NaN;
    return Number.isNaN(ends) || ends > Date.now() ? session : undefined;
  }

  /** Whether `found`, a request's session, is `operator`'s. */
  function isOperators(found: AuthSession, operator: AuthOperator): boolean {
    const user = found.user as { readonly id?: unknown };
    const session = found.session as { readonly id?: unknown };
    return (
      user.id === operator.id &&
      (operator.sessionId === undefined || session.id === operator.sessionId)
    );
  }

  /**
   * The headers to verify with: the request's, with only the session's own
   * cookies. Without a `two_factor` cookie, better-auth's verify-totp can
   * only check the code against the session, never finish another sign-in.
   */
  async function sessionHeaders(req: BunRequest): Promise<Headers> {
    const { authCookies } = await context;
    const names = [
      authCookies.sessionToken?.name,
      authCookies.sessionData?.name,
    ];
    const headers = bodilessHeaders(req);
    const pairs = (headers.get("cookie") ?? "")
      .split(";")
      .map((pair) => pair.trim())
      .filter((pair) => {
        const at = pair.indexOf("=");
        const name = (at === -1 ? pair : pair.slice(0, at)).trim();
        return names.some((base) => isCookie(name, base));
      });
    if (pairs.length === 0) headers.delete("cookie");
    else headers.set("cookie", pairs.join("; "));
    return headers;
  }

  /** Runs a better-auth check: `false` when it refuses, rethrowing a failure. */
  async function passes(check: () => Promise<unknown>): Promise<boolean> {
    try {
      await check();
      return true;
    } catch (error) {
      if (isRefusal(error)) return false;
      throw error;
    }
  }

  return Object.freeze({
    async end(operator, exchange) {
      const ctx = await context;
      if (operator.sessionId !== undefined && operator.sessionId !== "") {
        const sessions = await ctx.internalAdapter.listSessions(operator.id);
        const session = sessions.find((row) => row.id === operator.sessionId);
        if (typeof session?.token === "string" && session.token !== "")
          await ctx.internalAdapter.deleteSession(session.token);
      }
      if (exchange === undefined || exchange.res.headersSent) return;
      // The cookies are cleared only when they are this session's: a request
      // carrying another session is never signed out by it.
      const current = await resolveSession(auth, exchange.req);
      if (current !== null && !isOperators(current, operator)) return;
      if (typeof api.signOut !== "function") return;
      const answer = await api.signOut({
        headers: bodilessHeaders(exchange.req),
        asResponse: true,
      });
      const cookies = answer.headers.getSetCookie();
      if (cookies.length > 0) exchange.res.append("Set-Cookie", cookies);
    },

    async factors(operator) {
      return [...(await factorsOf(operator))];
    },

    async verify(req, operator, given) {
      const { password, code } = given ?? {};
      if (password === undefined && code === undefined) return false;
      if (operator.realActor !== undefined) return false;
      const current = await resolveSession(auth, req);
      if (current === null || !isOperators(current, operator)) return false;
      // Read from the store, not the cookie cache: better-auth 1.7.8's
      // verify-totp accepts a code on a session it has already deleted.
      if ((await liveSession(operator)) === undefined) return false;
      const factors = await factorsOf(operator);
      if (password !== undefined) {
        if (
          typeof password !== "string" ||
          !factors.has("password") ||
          typeof api.verifyPassword !== "function"
        )
          return false;
        const headers = await sessionHeaders(req);
        const verifyPassword = api.verifyPassword;
        if (
          !(await passes(() => verifyPassword({ body: { password }, headers })))
        )
          return false;
      }
      if (code !== undefined) {
        if (
          typeof code !== "string" ||
          !factors.has("totp") ||
          typeof api.verifyTOTP !== "function"
        )
          return false;
        const headers = await sessionHeaders(req);
        const verifyTOTP = api.verifyTOTP;
        if (!(await passes(() => verifyTOTP({ body: { code }, headers }))))
          return false;
      }
      return true;
    },
  } satisfies AuthSessions);
}
