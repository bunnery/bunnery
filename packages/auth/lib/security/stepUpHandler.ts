/**
 * `stepUpHandler` (bunnery/bunnery#937): the routes a step-up
 * page calls to sign the signed-in user in again with a password and a TOTP
 * code, making the fresh session `sessionStepUp` asks for, without signing
 * the tab that asked out on the way. JSON in and out; the page is the app's,
 * or @bunnery/ui's security UI's (`securityUi({ stepUp: { endpoint } })`).
 *
 * better-auth's two-factor plugin gets in the way of the obvious page in two
 * ways, both measured on 1.7.27 (#937):
 *
 * - a password that still needs its code is answered by expiring the session
 *   cookie, and a popup shares the tab's cookies, so forwarding that answer
 *   signs the tab out before the code is in;
 * - a code verified on a request that carries a session is checked against
 *   that session and makes no new one, so the session stays too old.
 *
 * So the password step forwards none of the session's cookies, and the code
 * goes to better-auth without them. The rest:
 *
 * - better-auth is called through its own routes (`auth.handler`), never
 *   `auth.api`, so its rate limiter (which `auth.api` skips), its origin
 *   check, its hooks and `sessionFactors()` see a normal sign-in;
 * - the e-mail address is the session's own, and a code that ends in another
 *   user's session (a `two_factor` cookie someone else's sign-in left in the
 *   browser) has that session revoked and nothing forwarded;
 * - `trust_device` is stripped from what is sent and never set: a trusted
 *   device skips the code, and its session would record the password alone;
 * - a `POST` must be JSON from a trusted origin (login CSRF).
 */
import type {
  BunRequest,
  BunResponse,
  LoggerLike,
  NextFunction,
} from "@bunnery/common";
import { BunRouter } from "@bunnery/common";
import { ConfigError } from "@bunnery/common/lib/errors";
import {
  assertAuthInstance,
  instanceBasePath,
  resolveOptions,
} from "../options";
import { resolveSession } from "../session";
import type { AuthInstance } from "../types";

/** Where {@link stepUpHandler}'s router is meant to be mounted by default. */
const DEFAULT_BASE_PATH = "/api/auth-step-up";

/** The second factors the handler verifies, in the order `methods` lists them. */
const METHODS = ["totp"] as const;

/** Options for {@link stepUpHandler}. */
export interface StepUpHandlerOptions {
  /**
   * Where the router is meant to be mounted (`app.use(stepUp.basePath,
   * stepUp.router)`). Default `"/api/auth-step-up"`. It may not equal or sit
   * under better-auth's own base path, which better-auth's mount answers
   * whole.
   */
  readonly basePath?: string;
  /**
   * Whether the session the request came with is revoked once the step-up
   * has made the new one, so the cookie the browser just replaced cannot be
   * replayed. Default `true`; `false` leaves it to expire.
   */
  readonly revokePrevious?: boolean;
  /**
   * For a user without two-factor: `"when-enabled"` (the default) completes
   * the step-up with the password alone, as a sign-in would (`sessionStepUp`'s
   * `factors` still decides whether that is enough); `"required"` refuses it
   * (`422 SECOND_FACTOR_NOT_SET_UP`) and revokes the session the password
   * made, never forwarding it.
   */
  readonly secondFactor?: "when-enabled" | "required";
  /**
   * The origins a `POST` may come from, besides the request's own. Default:
   * better-auth's own trusted origins (its `baseURL`'s origin and
   * `trustedOrigins`). Given, it replaces them.
   */
  readonly trustedOrigins?: readonly string[];
  /**
   * The header the handler sets to the client's address on its calls to
   * better-auth, after removing any copy a client sent: `mountAuth`'s option
   * of the same name, and set to the same value, so better-auth's rate
   * limiter keys the step-up's sign-in per client. Name it in better-auth's
   * `advanced.ipAddress.ipAddressHeaders`. Default `x-bun-auth-client-ip`.
   */
  readonly clientIpHeader?: string;
  /** Where a failed better-auth answer is logged: any logger @bunnery/common accepts. Default @bunnery/common's console logger. */
  readonly logger?: LoggerLike;
}

/** What {@link stepUpHandler} returns. */
export interface StepUpHandler {
  /** The routes, relative to the mount: `GET /state`, `POST /password`, `POST /totp`. */
  readonly router: BunRouter;
  /** Where to mount `router`: the `basePath` option, normalised. */
  readonly basePath: string;
}

/**
 * Test seams for the rules the handler exists for, each off only to prove
 * a test catches its removal. Not part of the package's entries.
 *
 * @internal
 */
export interface StepUpHandlerInternals {
  /** Forward the session's cookies from the password step's answer (rule 1 off). */
  readonly forwardSessionCookies?: boolean;
  /** Send the session's cookies to better-auth at the code step (rule 2 off). */
  readonly sendSessionCookies?: boolean;
  /** Call `auth.api` instead of `auth.handler` (skips better-auth's limiter). */
  readonly viaApi?: boolean;
}

/** An answer of the handler's own: a refusal in @bunnery/auth's problem shape. */
interface Problem {
  /** The HTTP status. */
  readonly status: number;
  /** The machine-readable code. */
  readonly code: string;
  /** The status's title. */
  readonly title: string;
  /** What happened, in words. */
  readonly detail: string;
}

/** Problems by code; `detail` may be replaced per answer. */
const PROBLEMS = {
  UNAUTHORIZED: {
    status: 401,
    code: "UNAUTHORIZED",
    title: "Unauthorized",
    detail: "A step-up needs a signed-in session.",
  },
  INVALID_CREDENTIALS: {
    status: 401,
    code: "INVALID_CREDENTIALS",
    title: "Unauthorized",
    detail: "The password is not right.",
  },
  INVALID_CODE: {
    status: 401,
    code: "INVALID_CODE",
    title: "Unauthorized",
    detail: "The code is not right, or it has expired.",
  },
  CHALLENGE_EXPIRED: {
    status: 401,
    code: "CHALLENGE_EXPIRED",
    title: "Unauthorized",
    detail:
      "There is no password step waiting for a code, or it expired: enter the password again.",
  },
  DIFFERENT_USER: {
    status: 403,
    code: "DIFFERENT_USER",
    title: "Forbidden",
    detail:
      "The code belongs to another user's sign-in, not the signed-in one.",
  },
  FORBIDDEN_ORIGIN: {
    status: 403,
    code: "FORBIDDEN_ORIGIN",
    title: "Forbidden",
    detail: "The request does not come from a trusted origin.",
  },
  UNSUPPORTED_MEDIA_TYPE: {
    status: 415,
    code: "UNSUPPORTED_MEDIA_TYPE",
    title: "Unsupported Media Type",
    detail: "The body must be JSON (Content-Type: application/json).",
  },
  SECOND_FACTOR_NOT_SET_UP: {
    status: 422,
    code: "SECOND_FACTOR_NOT_SET_UP",
    title: "Unprocessable Content",
    detail:
      "The signed-in user has no second factor this step-up can verify (TOTP).",
  },
  TOO_MANY_ATTEMPTS: {
    status: 429,
    code: "TOO_MANY_ATTEMPTS",
    title: "Too Many Requests",
    detail: "Too many codes for this password step: enter the password again.",
  },
  ACCOUNT_LOCKED: {
    status: 429,
    code: "ACCOUNT_LOCKED",
    title: "Too Many Requests",
    detail:
      "Too many wrong codes: the account's second factor is locked for a while.",
  },
  TOO_MANY_REQUESTS: {
    status: 429,
    code: "TOO_MANY_REQUESTS",
    title: "Too Many Requests",
    detail: "Too many requests: try again later.",
  },
} as const satisfies Record<string, Problem>;

/** What the handler reads of better-auth's resolved context (`auth.$context`). */
interface StepUpContext {
  /** The cookies better-auth keeps a session in. */
  readonly authCookies: Readonly<
    Record<
      "sessionToken" | "sessionData" | "dontRememberToken" | "accountData",
      { readonly name: string } | undefined
    >
  >;
  /** A plugin cookie's name and attributes (`two_factor`, `trust_device`). */
  readonly createAuthCookie: (name: string) => { readonly name: string };
  /** Whether `url` is one of better-auth's trusted origins. */
  readonly isTrustedOrigin: (
    url: string,
    settings?: { allowRelativePaths: boolean },
  ) => boolean;
  /** better-auth's adapter over its own tables. */
  readonly internalAdapter: {
    /** Deletes a session by its token. */
    readonly deleteSession: (token: string) => Promise<unknown>;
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

/** The cookie names the handler sorts: the session's (with their chunks), and the two-factor plugin's. */
interface CookieNames {
  /** `session_token`, `session_data`, `account_data` (and their `.N` chunks). */
  readonly session: readonly string[];
  /** `dont_remember`: a session cookie, kept on the code step's request so the new session is remembered as the old one was. */
  readonly dontRemember: string | undefined;
  /** `trust_device`, never sent nor set. */
  readonly trustDevice: string;
}

/** A `Set-Cookie` line's or `Cookie` pair's cookie name. */
function cookieName(text: string): string {
  const at = text.indexOf("=");
  return (at === -1 ? text : text.slice(0, at)).trim();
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

/** `path` with one leading slash and no trailing one (`""` for the root). */
function normalisePath(path: string): string {
  const trimmed = path.trim().replace(/\/+$/, "");
  return trimmed === "" || trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

/** Whether `path` is `base` or sits under it. */
function isWithin(path: string, base: string): boolean {
  return base === "" || path === base || path.startsWith(`${base}/`);
}

/** Sends a problem+json answer. */
function sendProblem(
  res: BunResponse,
  problem: Problem,
  detail?: string,
): void {
  if (res.headersSent) return;
  res.status(problem.status);
  res.setHeader("Content-Type", "application/problem+json");
  res.setHeader("Cache-Control", "no-store");
  res.send(
    JSON.stringify({
      type: `urn:bun-auth:error:${problem.code}`,
      title: problem.title,
      status: problem.status,
      code: problem.code,
      detail: detail ?? problem.detail,
    }),
  );
}

/** Sends a JSON answer, with the cookies to set. */
function sendJson(
  res: BunResponse,
  body: unknown,
  cookies: readonly string[] = [],
): void {
  if (cookies.length > 0) res.setHeader("Set-Cookie", [...cookies]);
  res.status(200);
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.send(JSON.stringify(body));
}

/** better-auth's answer, read once. */
interface Upstream {
  /** Its status. */
  readonly status: number;
  /** Its JSON body, `{}` when it has none. */
  readonly body: Record<string, unknown>;
  /** Its `Set-Cookie` lines. */
  readonly cookies: string[];
  /** Its retry hint, in seconds, when it gave one. */
  readonly retryAfter: string | null;
}

/** Reads a better-auth `Response`. */
async function readUpstream(response: Response): Promise<Upstream> {
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "object" && parsed !== null) {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    // An empty or non-JSON answer (a bare 500).
  }
  return {
    status: response.status,
    body,
    cookies: response.headers.getSetCookie(),
    retryAfter:
      response.headers.get("retry-after") ??
      response.headers.get("x-retry-after"),
  };
}

/**
 * The routes a step-up page calls (bunnery/bunnery#937): the signed-in
 * user enters their password, then a TOTP code, and gets a new session that
 * `sessionStepUp` counts as fresh (with `sessionFactors()`, made with
 * `password` and `totp`), without the tab that asked being signed out on
 * the way. Mount it on a @bunnery/common router or adapter beside better-auth:
 *
 * ```ts
 * const stepUp = stepUpHandler(auth);
 * app.use(stepUp.basePath, stepUp.router);
 * createSecurityApi({
 *   ...,
 *   stepUp: sessionStepUp(auth, { maxAge: "10m", factors: [["password", "totp"]], challenge: "/security/step-up" }),
 * });
 * ```
 *
 * - `GET /state`: `{ user: { id, email, name }, twoFactor, methods }`, or `401`.
 * - `POST /password` `{ password }`: signs in with the session's own e-mail.
 *   `{ next: "totp", methods }` while a code is due (only better-auth's
 *   `two_factor` cookie is forwarded), or `{ ok: true }` for a user without
 *   two-factor (`secondFactor: "when-enabled"`).
 * - `POST /totp` `{ code }`: `{ ok: true }`, setting the new session's cookie.
 *
 * Refusals are `application/problem+json` with a `code`: `UNAUTHORIZED`,
 * `INVALID_CREDENTIALS`, `INVALID_CODE`, `CHALLENGE_EXPIRED`,
 * `DIFFERENT_USER`, `FORBIDDEN_ORIGIN`, `UNSUPPORTED_MEDIA_TYPE`,
 * `SECOND_FACTOR_NOT_SET_UP`, `TOO_MANY_ATTEMPTS`, `ACCOUNT_LOCKED`,
 * `TOO_MANY_REQUESTS`. A better-auth answer none of those covers (a `5xx`)
 * goes to the app's error handlers.
 *
 * Needs better-auth's `twoFactor()` plugin for the code step; the client's
 * address is handed over in the `clientIpHeader` header, as `mountAuth` does
 * (`x-bun-auth-client-ip` by default): give both the same one.
 *
 * @throws ConfigError (@bunnery/common's) for an invalid option or a value that is
 * not a better-auth instance.
 */
export function stepUpHandler(
  auth: AuthInstance,
  options?: StepUpHandlerOptions,
): StepUpHandler {
  return createStepUpHandler(auth, options, {});
}

/**
 * {@link stepUpHandler} with its test seams ({@link StepUpHandlerInternals}).
 *
 * @internal
 */
export function createStepUpHandler(
  auth: AuthInstance,
  options: StepUpHandlerOptions = {},
  internals: StepUpHandlerInternals,
): StepUpHandler {
  const where = "stepUpHandler()";
  assertAuthInstance(auth, where);
  if (typeof options !== "object" || options === null) {
    throw new ConfigError(`${where}: options must be an object`, {});
  }
  const rawBase = options.basePath ?? DEFAULT_BASE_PATH;
  if (typeof rawBase !== "string" || !rawBase.startsWith("/")) {
    throw new ConfigError(`${where}: basePath must be a path starting with /`, {
      basePath: rawBase,
    });
  }
  const basePath = normalisePath(rawBase);
  const authBase = instanceBasePath(auth);
  if (basePath === "" || isWithin(basePath, authBase)) {
    throw new ConfigError(
      `${where}: basePath ${rawBase} may not be the root, nor equal or sit under better-auth's base path ${authBase}, which better-auth's mount answers whole`,
      { basePath: rawBase, authBasePath: authBase },
    );
  }
  const { revokePrevious = true, secondFactor = "when-enabled" } = options;
  if (typeof revokePrevious !== "boolean") {
    throw new ConfigError(`${where}: revokePrevious must be a boolean`, {
      revokePrevious,
    });
  }
  if (secondFactor !== "when-enabled" && secondFactor !== "required") {
    throw new ConfigError(
      `${where}: secondFactor must be "when-enabled" or "required"`,
      { secondFactor },
    );
  }
  const trusted = options.trustedOrigins;
  if (
    trusted !== undefined &&
    (!Array.isArray(trusted) ||
      !trusted.every((origin) => typeof origin === "string"))
  ) {
    throw new ConfigError(
      `${where}: trustedOrigins must be an array of origins`,
      { trustedOrigins: trusted },
    );
  }
  const trustedOrigins =
    trusted === undefined
      ? undefined
      : new Set(trusted.map((origin) => origin.replace(/\/+$/, "")));
  // mountAuth's resolver, for the same header rules and the same logger.
  const { clientIpHeader, logger } = resolveOptions(
    auth,
    { clientIpHeader: options.clientIpHeader, logger: options.logger },
    where,
  );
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

  const context = auth.$context as unknown as Promise<StepUpContext>;
  let names: Promise<CookieNames> | undefined;
  /** The cookie names, read from better-auth's context once. */
  const cookieNames = (): Promise<CookieNames> =>
    (names ??= context.then((ctx) => ({
      session: [
        ctx.authCookies.sessionToken?.name,
        ctx.authCookies.sessionData?.name,
        ctx.authCookies.accountData?.name,
      ].filter((name): name is string => typeof name === "string"),
      dontRemember: ctx.authCookies.dontRememberToken?.name,
      trustDevice: ctx.createAuthCookie("trust_device").name,
    })));
  /** Whether a cookie is one of the session's (`dont_remember` included). */
  const isSessionCookie = (name: string, known: CookieNames) =>
    known.session.some((base) => isCookie(name, base)) ||
    isCookie(name, known.dontRemember);

  /** The methods the user can step up with: TOTP when it is on for them. */
  async function methodsFor(userId: string, enabled: boolean) {
    if (!enabled || !totpOffered) return [];
    const ctx = await context;
    const row = (await ctx.adapter.findOne({
      model: twoFactorTable,
      where: [{ field: "userId", value: userId }],
    })) as { verified?: unknown } | null;
    return row !== null && row.verified !== false ? [...METHODS] : [];
  }

  /** The request's own origin, as the browser addressed it. */
  function ownOrigin(req: BunRequest): string {
    return `${req.protocol}://${req.get("host") ?? req.host}`;
  }

  /** Whether `origin` may `POST` here. */
  async function originAllowed(req: BunRequest, origin: string) {
    if (origin === ownOrigin(req)) return true;
    if (trustedOrigins !== undefined) return trustedOrigins.has(origin);
    const ctx = await context;
    return ctx.isTrustedOrigin(origin, { allowRelativePaths: false });
  }

  /** The login-CSRF checks of a `POST`: JSON, from a trusted origin. */
  async function postRefusal(req: BunRequest): Promise<Problem | undefined> {
    const origin = req.get("origin");
    if (origin === null || origin === undefined || origin === "") {
      return PROBLEMS.FORBIDDEN_ORIGIN;
    }
    if (!(await originAllowed(req, origin))) return PROBLEMS.FORBIDDEN_ORIGIN;
    const type = (req.get("content-type") ?? "").toLowerCase();
    if (type.split(";")[0].trim() !== "application/json") {
      return PROBLEMS.UNSUPPORTED_MEDIA_TYPE;
    }
    return undefined;
  }

  /** A string field of the JSON body, read once the body is in. */
  async function field(req: BunRequest, name: string): Promise<string> {
    await req.ready();
    const body = req.body as unknown;
    const value =
      typeof body === "object" && body !== null
        ? (body as Record<string, unknown>)[name]
        : undefined;
    return typeof value === "string" ? value : "";
  }

  /**
   * The headers better-auth is called with: the request's, with the client
   * address set as `mountAuth` sets it, a JSON body's type, and `cookie`
   * rebuilt from `keep`'s choice of the request's cookies.
   */
  function upstreamHeaders(
    req: BunRequest,
    keep: (name: string) => boolean,
  ): Headers {
    const headers = new Headers(req.headersObj);
    headers.delete("content-length");
    headers.delete("transfer-encoding");
    headers.set("content-type", "application/json");
    headers.delete(clientIpHeader);
    if (req.clientAddress) headers.set(clientIpHeader, req.clientAddress);
    const pairs = (headers.get("cookie") ?? "")
      .split(";")
      .map((pair) => pair.trim())
      .filter((pair) => pair !== "" && keep(cookieName(pair)));
    if (pairs.length === 0) headers.delete("cookie");
    else headers.set("cookie", pairs.join("; "));
    return headers;
  }

  /** Calls better-auth's route `path` (under its base path) with `body`. */
  async function callAuth(
    req: BunRequest,
    path: "/sign-in/email" | "/two-factor/verify-totp",
    body: Record<string, unknown>,
    headers: Headers,
  ): Promise<Upstream> {
    if (internals.viaApi === true) {
      const api = auth.api as unknown as Record<
        string,
        (input: {
          body: unknown;
          headers: Headers;
          asResponse: true;
        }) => Promise<Response>
      >;
      const method = path === "/sign-in/email" ? "signInEmail" : "verifyTOTP";
      return readUpstream(
        await api[method]({ body, headers, asResponse: true }),
      );
    }
    const url = new URL(`${authBase}${path}`, ownOrigin(req));
    const answer = await auth.handler(
      new Request(url.href, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      }),
    );
    return readUpstream(answer);
  }

  /** Revokes the session whose token is `token`, if any. */
  async function revoke(token: unknown): Promise<void> {
    if (typeof token !== "string" || token === "") return;
    const ctx = await context;
    await ctx.internalAdapter.deleteSession(token);
  }

  /**
   * The refusal for a failed better-auth answer, or `undefined` when none
   * covers it (it then goes to the error handlers).
   */
  function refusalFor(upstream: Upstream): Problem | undefined {
    const code =
      typeof upstream.body.code === "string" ? upstream.body.code : "";
    if (code === "INVALID_ORIGIN") return PROBLEMS.FORBIDDEN_ORIGIN;
    if (code === "ACCOUNT_TEMPORARILY_LOCKED") return PROBLEMS.ACCOUNT_LOCKED;
    if (code === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE") {
      return PROBLEMS.TOO_MANY_ATTEMPTS;
    }
    if (code === "INVALID_TWO_FACTOR_COOKIE") return PROBLEMS.CHALLENGE_EXPIRED;
    if (code === "INVALID_CODE") return PROBLEMS.INVALID_CODE;
    if (code === "TOTP_NOT_ENABLED") return PROBLEMS.SECOND_FACTOR_NOT_SET_UP;
    if (code === "INVALID_EMAIL_OR_PASSWORD") {
      return PROBLEMS.INVALID_CREDENTIALS;
    }
    if (upstream.status === 429) return PROBLEMS.TOO_MANY_REQUESTS;
    return undefined;
  }

  /** Sends the refusal for a failed better-auth answer, or hands it to the error handlers. */
  function refuseUpstream(
    req: BunRequest,
    res: BunResponse,
    next: NextFunction,
    upstream: Upstream,
    cookies: readonly string[],
  ): void {
    const problem = refusalFor(upstream);
    if (problem === undefined) {
      logger.error(
        `@bunnery/auth: better-auth answered ${upstream.status} to a step-up (${req.method} ${req.path})`,
        {
          status: upstream.status,
          code:
            typeof upstream.body.code === "string"
              ? upstream.body.code
              : undefined,
        },
      );
      next(
        new Error(
          `stepUpHandler(): better-auth answered ${upstream.status}${typeof upstream.body.code === "string" ? ` ${upstream.body.code}` : ""}`,
        ),
      );
      return;
    }
    if (cookies.length > 0) res.setHeader("Set-Cookie", [...cookies]);
    if (problem.status === 429 && upstream.retryAfter !== null) {
      res.setHeader("Retry-After", upstream.retryAfter);
    }
    sendProblem(res, problem);
  }

  /** Wraps a route so a throw goes to the error handlers. */
  const route =
    (
      handler: (
        req: BunRequest,
        res: BunResponse,
        next: NextFunction,
      ) => Promise<void>,
    ) =>
    async (req: BunRequest, res: BunResponse, next: NextFunction) => {
      try {
        await handler(req, res, next);
      } catch (error) {
        next(error as Error);
      }
    };

  const router = new BunRouter();

  router.get(
    "/state",
    route(async (req, res) => {
      const found = await resolveSession(auth, req);
      if (found === null) {
        sendProblem(res, PROBLEMS.UNAUTHORIZED);
        return;
      }
      const user = found.user as {
        id: string;
        email?: unknown;
        name?: unknown;
        twoFactorEnabled?: unknown;
      };
      const twoFactor = user.twoFactorEnabled === true;
      sendJson(res, {
        user: {
          id: user.id,
          email: typeof user.email === "string" ? user.email : "",
          name: typeof user.name === "string" ? user.name : "",
        },
        twoFactor,
        methods: await methodsFor(user.id, twoFactor),
      });
    }),
  );

  router.post(
    "/password",
    route(async (req, res, next) => {
      const refusal = await postRefusal(req);
      if (refusal !== undefined) {
        sendProblem(res, refusal);
        return;
      }
      const found = await resolveSession(auth, req);
      if (found === null) {
        sendProblem(res, PROBLEMS.UNAUTHORIZED);
        return;
      }
      const user = found.user as { id: string; email?: unknown };
      const previous = (found.session as { token?: unknown }).token;
      const known = await cookieNames();
      const upstream = await callAuth(
        req,
        "/sign-in/email",
        {
          email: typeof user.email === "string" ? user.email : "",
          password: await field(req, "password"),
        },
        upstreamHeaders(req, (name) => !isCookie(name, known.trustDevice)),
      );
      const withoutTrust = upstream.cookies.filter(
        (line) => !isCookie(cookieName(line), known.trustDevice),
      );
      const withoutSession = withoutTrust.filter(
        (line) =>
          internals.forwardSessionCookies === true ||
          !isSessionCookie(cookieName(line), known),
      );
      if (upstream.status !== 200) {
        refuseUpstream(req, res, next, upstream, withoutSession);
        return;
      }
      if (upstream.body.twoFactorRedirect === true) {
        const offered = Array.isArray(upstream.body.twoFactorMethods)
          ? upstream.body.twoFactorMethods
          : [];
        const methods = METHODS.filter((method) => offered.includes(method));
        if (methods.length === 0) {
          // Only factors this handler does not verify (OTP): forward
          // nothing, so no challenge is left waiting.
          sendProblem(res, PROBLEMS.SECOND_FACTOR_NOT_SET_UP);
          return;
        }
        sendJson(res, { next: "totp", methods }, withoutSession);
        return;
      }
      // No two-factor: the password made a full session.
      const made = (upstream.body as { token?: unknown }).token;
      if (secondFactor === "required") {
        await revoke(made);
        sendProblem(res, PROBLEMS.SECOND_FACTOR_NOT_SET_UP);
        return;
      }
      if (revokePrevious && previous !== made) await revoke(previous);
      sendJson(res, { ok: true }, withoutTrust);
    }),
  );

  router.post(
    "/totp",
    route(async (req, res, next) => {
      const refusal = await postRefusal(req);
      if (refusal !== undefined) {
        sendProblem(res, refusal);
        return;
      }
      const found = await resolveSession(auth, req);
      if (found === null) {
        sendProblem(res, PROBLEMS.UNAUTHORIZED);
        return;
      }
      const userId = (found.user as { id: string }).id;
      const previous = (found.session as { token?: unknown }).token;
      const known = await cookieNames();
      // Without the session's cookies better-auth verifies the code against
      // the two-factor cookie and makes a new session. `dont_remember` stays,
      // so the new session is remembered as the old one was.
      const upstream = await callAuth(
        req,
        "/two-factor/verify-totp",
        { code: await field(req, "code") },
        upstreamHeaders(
          req,
          (name) =>
            !isCookie(name, known.trustDevice) &&
            (internals.sendSessionCookies === true ||
              !known.session.some((base) => isCookie(name, base))),
        ),
      );
      const withoutTrust = upstream.cookies.filter(
        (line) => !isCookie(cookieName(line), known.trustDevice),
      );
      const withoutSession = withoutTrust.filter(
        (line) => !isSessionCookie(cookieName(line), known),
      );
      if (upstream.status !== 200) {
        refuseUpstream(req, res, next, upstream, withoutSession);
        return;
      }
      const made = (upstream.body as { token?: unknown }).token;
      const madeFor = (upstream.body as { user?: { id?: unknown } }).user?.id;
      if (madeFor !== userId) {
        await revoke(made);
        sendProblem(res, PROBLEMS.DIFFERENT_USER);
        return;
      }
      if (revokePrevious && previous !== made) await revoke(previous);
      sendJson(res, { ok: true }, withoutTrust);
    }),
  );

  return Object.freeze({ router, basePath });
}
