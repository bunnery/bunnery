/**
 * better-auth on @bunnery/common: `authHandler` is the middleware that
 * hands each request under the base path to better-auth, and `mountAuth`
 * registers it on a router or adapter with the checks that need the app.
 */
import type {
  BunRequest,
  BunResponse,
  BunRouter,
  LogFields,
  Logger,
  NextFunction,
  RouterHandler,
} from "@bunnery/common";
import { isArray, isObject } from "@bunnery/common/lib/utils/native";
import { readError } from "@bunnery/contract/lib/readError";
import { webRequestSource } from "@bunnery/common/lib/webRequest";
import { ConfigError } from "@bunnery/common/lib/errors";
import { createDoubleCaptchaCheck, doubleCaptchaWarning } from "./captcha";
import type { DoubleCaptchaCheck } from "./captcha";
import { reportServerError, withClientAddress } from "./handover";
import type { LimiterCheck } from "./limiter";
import { createLimiterCheck } from "./limiter";
import {
  assertAuthInstance,
  configurationWarnings,
  createWarner,
  rateLimitWarning,
  resolveOptions,
  throwsErrors,
} from "./options";
import type { ResolvedAuthOptions, WarningKind } from "./options";
import { wasReadSealed } from "./sealed";
import type { AuthInstance, BunAuthOptions } from "./types";

/** The warning for a body that reached @bunnery/auth without its bytes. */
const BODY_BYTES_WARNING =
  "@bunnery/auth: request bodies reach better-auth rebuilt from their parsed " +
  "value, not as sent, because the adapter reads them before any " +
  "middleware without keeping their bytes (request: { retainBuffer: false } " +
  "without deferBody). better-auth reads such a JSON or form body " +
  "correctly; to hand over the exact bytes, leave retainBuffer at its " +
  "default or set deferBody: true.";

/** The warning for a sign-in @bunnery/security identified while its body was still encrypted. */
function sealedSignInWarning(path: string): string {
  return (
    `@bunnery/auth: authSignInProfiles' identify() read ${path} while its ` +
    "body was still encrypted, so it found no username, and @bunnery/security's " +
    "limits keyed on one (attempts per account, credential stuffing, password " +
    "spraying) did not count the attempt. Open the request before " +
    "@bunnery/security's route stage reads it: register encryptedRoute() on " +
    "better-auth's base path before installSecurity(), not in mountAuth's before."
  );
}

/** What a mount keeps between requests. */
interface MountState {
  /** The resolved options. */
  readonly options: ResolvedAuthOptions;
  /** Logs each warning once. */
  readonly warn: (
    kind: WarningKind,
    message: string,
    fields?: LogFields,
    once?: string,
  ) => void;
  /** Whether better-auth throws its internal errors (`onAPIError.throw`). */
  readonly throws: boolean;
  /** The two-limiters check, while it still has to run. */
  readonly limiter: LimiterCheck;
  /** The double-CAPTCHA check, when the instance has better-auth's `captcha` plugin. */
  readonly doubleCaptcha: DoubleCaptchaCheck | undefined;
}

/** Sets up one mount: resolves the options and logs the configuration warnings. */
function createMount(
  auth: AuthInstance,
  options: BunAuthOptions | undefined,
  where: string,
  fallbackLogger?: Logger,
): MountState {
  assertAuthInstance(auth, where);
  const resolved = resolveOptions(auth, options, where, fallbackLogger);
  const warn = createWarner(resolved);
  for (const [kind, message, fields] of configurationWarnings(auth, resolved)) {
    warn(kind, message, fields);
  }
  return {
    options: resolved,
    warn,
    throws: throwsErrors(auth),
    limiter: createLimiterCheck(auth),
    doubleCaptcha: resolved.warn ? createDoubleCaptchaCheck(auth) : undefined,
  };
}

/** The request to hand over: the body as received, `undefined` when it must wait for the read. */
function webRequestOf(req: BunRequest): Request | undefined {
  try {
    return req.webRequest();
  } catch (error) {
    if (error instanceof TypeError) return undefined;
    throw error;
  }
}

/** The middleware itself, over a set-up mount. */
function handlerFor(auth: AuthInstance, mount: MountState): RouterHandler {
  const { options, warn, limiter, doubleCaptcha } = mount;
  return async (req: BunRequest, res: BunResponse, next: NextFunction) => {
    let response: Response;
    let request: Request;
    try {
      let received = webRequestOf(req);
      if (received === undefined) {
        // A read still in progress: wait for it, then the bytes are kept.
        await req.ready();
        received = req.webRequest();
      }
      if (webRequestSource(received) === "parsed") {
        warn("body-bytes", BODY_BYTES_WARNING, {});
      }
      if (wasReadSealed(req)) {
        warn("sealed-sign-in", sealedSignInWarning(req.path), {
          path: req.path,
        });
      }
      request = withClientAddress(
        received,
        options.clientIpHeader,
        req.clientAddress,
      );
      if (options.warn) {
        const other = await limiter.check(req);
        if (other !== undefined) {
          warn("rate-limit", rateLimitWarning(other), { other });
          limiter.done();
        }
      }
      response = await auth.handler(request);
    } catch (error) {
      // With onAPIError: { throw: true }, better-auth's internal errors land
      // here, for the app's error handlers and its logger.
      next(readError(error));
      return;
    }
    reportServerError(options.logger, request, response, mount.throws);
    if (doubleCaptcha !== undefined) {
      const found = await doubleCaptcha(req.request, response);
      if (found !== undefined) {
        warn(
          "double-captcha",
          doubleCaptchaWarning(found.path, found.rule),
          { ...found },
          found.path,
        );
      }
    }
    res.send(response);
  };
}

/**
 * The middleware that answers every request it sees with better-auth's
 * handler: the request handed over with its body as received
 * (`req.webRequest()`, whatever the adapter's body options) and with the
 * client's address, as @bunnery/common resolved it (`req.clientAddress`, through
 * `trustProxy`), in the `clientIpHeader` header in place of any copy the
 * client sent. Register it with `use` on better-auth's base path, which
 * {@link mountAuth} does for you:
 *
 * ```ts
 * app.use("/api/auth", authHandler(auth, { logger: app.logger }));
 * ```
 *
 * better-auth's own answers (`4xx` included) are sent as they are. An error
 * better-auth throws (`onAPIError: { throw: true }`) goes to the error
 * handlers; a `5xx` it answers itself is logged. The configuration warnings
 * are logged once, when this is called; see {@link BunAuthOptions.warn}.
 *
 * @throws ConfigError (@bunnery/common's) for an invalid option or a value that is
 * not a better-auth instance.
 */
export function authHandler(
  auth: AuthInstance,
  options?: BunAuthOptions,
): RouterHandler {
  return handlerFor(auth, createMount(auth, options, "authHandler()"));
}

/** Request options of an adapter, if `app` is one (`BunHttpAdapter#requestOpts`). */
function adapterBodyOptions(
  app: BunRouter,
):
  | { retainBuffer: boolean | undefined; deferBody: boolean | undefined }
  | undefined {
  const opts = "requestOpts" in app ? app.requestOpts : undefined;
  if (!isObject(opts)) return undefined;
  return {
    retainBuffer:
      "retainBuffer" in opts && typeof opts.retainBuffer === "boolean"
        ? opts.retainBuffer
        : undefined,
    deferBody:
      "deferBody" in opts && typeof opts.deferBody === "boolean"
        ? opts.deferBody
        : undefined,
  };
}

/**
 * Mounts better-auth on a @bunnery/common router or adapter: {@link authHandler}
 * registered with `app.use(basePath, …)` on the instance's base path (or
 * `options.basePath`), logging to the router's logger unless
 * `options.logger` is given. It reads the app's better-auth configuration and
 * never changes it. Beside the configuration warnings it warns, once, when
 * the adapter reads bodies without keeping their bytes (`retainBuffer: false`
 * without `deferBody`): better-auth then gets a body rebuilt from its parsed
 * value, which it reads correctly, but not byte for byte.
 *
 * ```ts
 * export const auth = betterAuth({
 *   database,
 *   emailAndPassword: { enabled: true },
 *   onAPIError: { throw: true },
 *   advanced: { ipAddress: { ipAddressHeaders: ["x-bun-auth-client-ip"] } },
 * });
 * mountAuth(app, auth);
 * app.get("/me", requireSession(auth), (req: AuthRequest<typeof auth>, res) => res.json(req.user));
 * ```
 *
 * Mount it ahead of the routes that need a session and after any CORS
 * middleware: better-auth answers no preflight itself.
 *
 * `options.before` runs handlers on the base path ahead of better-auth, in
 * their order, such as `encryptedRoute()` from `@bunnery/encryption/http`,
 * so better-auth gets the opened request:
 *
 * ```ts
 * mountAuth(app, auth, { before: [encryptedRoute(decryptor, { replay: { store } })] });
 * ```
 *
 * @throws ConfigError (@bunnery/common's) for an invalid option or a value that is
 * not a better-auth instance.
 */
export function mountAuth(
  app: BunRouter,
  auth: AuthInstance,
  options?: BunAuthOptions & {
    /**
     * Handlers that run on the base path ahead of better-auth, in their
     * order, each calling `next()` to go on or answering itself: an
     * `encryptedRoute()` that opens encrypted requests, a rate limit. They
     * run where better-auth does, so after everything registered on the
     * router before `mountAuth` (@bunnery/security's route stage among
     * it). Default: none.
     */
    before?: readonly RouterHandler[];
  },
): void {
  const { before = [], ...rest } = options ?? {};
  if (
    !isArray(before) ||
    before.some((handler) => typeof handler !== "function")
  ) {
    throw new ConfigError(
      "mountAuth(): before must be an array of middleware functions",
      {
        before: isArray(before)
          ? before.map((handler) => typeof handler)
          : typeof before,
      },
    );
  }
  const mount = createMount(auth, rest, "mountAuth()", app.logger);
  const body = adapterBodyOptions(app);
  if (body?.retainBuffer === false && body.deferBody !== true) {
    mount.warn("body-bytes", BODY_BYTES_WARNING, {});
  }
  app.use(mount.options.basePath, ...before, handlerFor(auth, mount));
}
