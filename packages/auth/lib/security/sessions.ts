/**
 * `authSessions`: the hooks
 * @bunnery/security's idle timeout needs (`createSecurityApi`'s `sessions`), from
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
 * Measured on better-auth 1.7.27:
 * a code verified on a signed-in session is accepted twice and its wrong
 * tries lock nothing, so @bunnery/security counts the tries and uses each code
 * once; this module never rate-limits.
 */
import type { BunRequest, BunResponse } from "@bunnery/common";
import { assertAuthInstance } from "../options";
import { hasPlugin, readPluginOptions } from "../plugins";
import {
  callMethod,
  hasMethod,
  readFlag,
  readMember,
  readObject,
  readObjects,
  readStringAt,
} from "../read";
import { resolveSession } from "../session";
import type { AuthInstance, AuthSession } from "../types";
import type { AuthOperator } from "./operator";

/** A factor a locked session can be unlocked with: @bunnery/security's `UnlockFactor`. */
type UnlockFactor = "password" | "totp";

/**
 * The hooks {@link authSessions} returns: the shape of @bunnery/security's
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
  readonly id: string | undefined;
  /** Its token, which better-auth deletes it by. */
  readonly token: string | undefined;
  /** When it expires (a `Date`, or a string or number from a store). */
  readonly expiresAt: Date | string | number | undefined;
}

/** better-auth refusing what it was given: an error with a `4xx` status. */
interface Refusal {
  /** The HTTP status better-auth answers with. */
  readonly statusCode: number;
}

/** Whether `error` is better-auth refusing what it was given (a `4xx`), not failing. */
function isRefusal(error: unknown): error is Refusal {
  return (
    typeof error === "object" &&
    error !== null &&
    "statusCode" in error &&
    typeof error.statusCode === "number" &&
    error.statusCode >= 400 &&
    error.statusCode < 500
  );
}

/** The sessions better-auth's internal adapter listed (none when it answered no list). */
function readSessionRows(answer: unknown): SessionRow[] {
  return readObjects(answer).map((row) => ({
    id: readStringAt(row, "id"),
    token: readStringAt(row, "token"),
    expiresAt: readExpiry(Reflect.get(row, "expiresAt")),
  }));
}

/** A session's expiry as a store gives it: a `Date`, a string or a number, else `undefined`. */
function readExpiry(value: unknown): Date | string | number | undefined {
  return value instanceof Date ||
    typeof value === "string" ||
    typeof value === "number"
    ? value
    : undefined;
}

/** A `Response` better-auth answered, or `undefined`. */
function readResponse(answer: unknown): Response | undefined {
  return answer instanceof Response ? answer : undefined;
}

/** What a call answers when its answer is not read. */
function ignore(): null {
  return null;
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
  const headers = new Headers(req.headersObj);
  for (const name of ["content-length", "content-type", "transfer-encoding"])
    headers.delete(name);
  return headers;
}

/**
 * `createSecurityApi`'s `sessions` hooks from the better-auth session, for
 * @bunnery/security's idle timeout: `end` signs an inactive operator out of the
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
 * are not limited here: @bunnery/security counts them and uses each code once.
 * An authenticator needs better-auth's `twoFactor()` plugin.
 *
 * @throws ConfigError (@bunnery/common's) for a value that is not a better-auth
 * instance.
 */
export function authSessions(auth: AuthInstance): AuthSessions {
  assertAuthInstance(auth, "authSessions()");
  const where = "authSessions()";
  const api: object = auth.api;
  const twoFactorOptions = readPluginOptions(auth, "two-factor");
  const totpOffered =
    hasPlugin(auth, "two-factor") &&
    readFlag(readMember(twoFactorOptions, "totpOptions"), "disable") !== true;
  const twoFactorTable =
    readStringAt(twoFactorOptions, "twoFactorTable") ?? "twoFactor";

  /** better-auth's resolved context. */
  async function contextOf(): Promise<object> {
    return await auth.$context;
  }

  /** better-auth's internal adapter over its own tables. */
  async function internalAdapter(): Promise<object | undefined> {
    return readMember(await contextOf(), "internalAdapter");
  }

  /** A user's live sessions, wherever better-auth stores them. */
  async function listSessions(userId: string): Promise<SessionRow[]> {
    return callMethod(
      where,
      await internalAdapter(),
      "listSessions",
      [userId],
      readSessionRows,
    );
  }

  /** What the account of `operator` can unlock with. */
  async function factorsOf(
    operator: AuthOperator,
  ): Promise<ReadonlySet<UnlockFactor>> {
    const found = new Set<UnlockFactor>();
    // Whoever acts through the session does not know the account's secrets.
    if (operator.realActor !== undefined) return found;
    const internal = await internalAdapter();
    const user = await callMethod(
      where,
      internal,
      "findUserById",
      [operator.id],
      readObject,
    );
    if (user === undefined) return found;
    const accounts = await callMethod(
      where,
      internal,
      "findAccounts",
      [operator.id],
      readObjects,
    );
    if (
      accounts.some((account) => {
        const password = readStringAt(account, "password");
        return (
          readStringAt(account, "providerId") === "credential" &&
          password !== undefined &&
          password !== ""
        );
      })
    ) {
      found.add("password");
    }
    if (totpOffered && readFlag(user, "twoFactorEnabled") === true) {
      const row = await callMethod(
        where,
        readMember(await contextOf(), "adapter"),
        "findOne",
        [
          {
            model: twoFactorTable,
            where: [{ field: "userId", value: operator.id }],
          },
        ],
        readObject,
      );
      // An authenticator still being set up is not one: a right code for it
      // would finish setting it up (better-auth's verify-totp), not unlock.
      if (row !== undefined && readFlag(row, "verified") !== false)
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
    const sessions = await listSessions(operator.id);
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
    return (
      readStringAt(found.user, "id") === operator.id &&
      (operator.sessionId === undefined ||
        readStringAt(found.session, "id") === operator.sessionId)
    );
  }

  /**
   * The headers to verify with: the request's, with only the session's own
   * cookies. Without a `two_factor` cookie, better-auth's verify-totp can
   * only check the code against the session, never finish another sign-in.
   */
  async function sessionHeaders(req: BunRequest): Promise<Headers> {
    const authCookies = readMember(await contextOf(), "authCookies");
    const names = [
      readStringAt(readMember(authCookies, "sessionToken"), "name"),
      readStringAt(readMember(authCookies, "sessionData"), "name"),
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
  async function passes<TAnswer>(
    check: () => Promise<TAnswer>,
  ): Promise<boolean> {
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
      if (operator.sessionId !== undefined && operator.sessionId !== "") {
        const sessions = await listSessions(operator.id);
        const session = sessions.find((row) => row.id === operator.sessionId);
        if (session?.token !== undefined && session.token !== "")
          await callMethod(
            where,
            await internalAdapter(),
            "deleteSession",
            [session.token],
            ignore,
          );
      }
      if (exchange === undefined || exchange.res.headersSent) return;
      // The cookies are cleared only when they are this session's: a request
      // carrying another session is never signed out by it.
      const current = await resolveSession(auth, exchange.req);
      if (current !== null && !isOperators(current, operator)) return;
      if (!hasMethod(api, "signOut")) return;
      const answer = await callMethod(
        where,
        api,
        "signOut",
        [{ headers: bodilessHeaders(exchange.req), asResponse: true }],
        readResponse,
      );
      if (answer === undefined) return;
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
          !hasMethod(api, "verifyPassword")
        )
          return false;
        const headers = await sessionHeaders(req);
        if (
          !(await passes(() =>
            callMethod(
              where,
              api,
              "verifyPassword",
              [{ body: { password }, headers }],
              ignore,
            ),
          ))
        )
          return false;
      }
      if (code !== undefined) {
        if (
          typeof code !== "string" ||
          !factors.has("totp") ||
          !hasMethod(api, "verifyTOTP")
        )
          return false;
        const headers = await sessionHeaders(req);
        if (
          !(await passes(() =>
            callMethod(
              where,
              api,
              "verifyTOTP",
              [{ body: { code }, headers }],
              ignore,
            ),
          ))
        )
          return false;
      }
      return true;
    },
  } satisfies AuthSessions);
}
