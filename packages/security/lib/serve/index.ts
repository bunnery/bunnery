/**
 * `./serve`: the engine around a plain `Bun.serve` (plan §3.4).
 *
 * ```ts
 * Bun.serve(hardenServe({
 *   port: 443,
 *   fetch: withSecurity(security, async (req, server) => app(req)),
 * }));
 * ```
 *
 * `withSecurity` turns each request into facts (the peer from
 * `server.requestIP()`, the client through @bunnery/common's trust-proxy
 * resolution), asks the engine, and answers a refusal itself; everything
 * else reaches the handler. `hardenServe` sets the listener's own limits.
 */
import process from "node:process";
import { ConfigError, createLogger, resolveLogger } from "@bunnery/common";
import type { Logger, LoggerLike, TrustProxyOption } from "@bunnery/common";
import { readError } from "@bunnery/contract";
import { refuses } from "../engine/actions";
import type { Decision } from "../engine/decision";
import type { Unchecked } from "../policy/unchecked";
import { isThenable } from "../engine/maybe";
import { requestFacts } from "../engine/facts";
import type { RequestFacts, SecurityIdentity } from "../engine/facts";
import type { Security } from "../engine/security";
import { policyInternals } from "../policy/compile";
import { createState, releaseState } from "../http/state";
import {
  answerChallenge,
  challengeResponse,
  completeQuietly,
  isChallengeAnswer,
} from "./challenge";
import { dropResponse, refusalResponse } from "./respond";
import { captchaResponse } from "../captcha/gate";
import type { CaptchaCheck } from "../captcha/gate";
import { bodyFields, tokenReader, withCookie } from "./captcha";

/** The part of a `Bun.serve` server `withSecurity` uses. */
export interface RequestIpServer {
  /** The socket peer of a request, as `Bun.Server#requestIP` returns it. */
  requestIP: (request: Request) => { readonly address: string } | null;
}

/** Options for {@link withSecurity}. */
export interface WithSecurityOptions {
  /**
   * The request's route profile: `"login"`, `"otp"`,
   * `"mfa"`, `"reset"`, `"signup"` or a name of the app's own, for the
   * rules scoped to it and the login defences. A plain `Bun.serve` has no
   * routes to mark, so it is asked of the request. Default: none.
   */
  readonly profile?: (request: Request) => string | undefined;
  /**
   * Which proxies in front of this listener to trust, with @bunnery/common's
   * `trustProxy` values (Express's `trust proxy`). Off by default: the
   * client is the socket peer and no forwarding header is read. Spread
   * @bunnery/common's `behindCloudflare()` or `behindRailway()` here. Deploy-time
   * configuration, never policy.
   */
  readonly trustProxy?: TrustProxyOption;
  /** A client-address header set by the outermost trusted proxy; see @bunnery/common's `clientIpHeader`. */
  readonly clientIpHeader?: string;
  /**
   * The answer to a refusal, in place of the default problem+json or HTML
   * page. Not called for `drop`. If it throws, the default is
   * sent and the error logged.
   */
  readonly renderBlock?: (
    decision: Decision,
    request: Request,
  ) => Response | Promise<Response>;
  /**
   * When the engine itself throws (a bug), answer `503` instead of letting
   * the request through. Default `false`: a defence bug must not take the
   * site down.
   */
  readonly failClosedOnEngineError?: boolean;
  /** Where engine and hook errors are logged. Default: a console logger named `bun-security`. */
  readonly logger?: LoggerLike;
  /**
   * Which of the handler's `404` answers are route-not-found (no route
   * matched), counted as the `route.notFound` event for counted rules and
   * the `not_found_per_minute` preset. A plain `Bun.serve` has no router to
   * tell, so the app says: `true` counts every `404`; a function is asked of
   * each `404` with the request and the answer (and `requestSecurity()`
   * still answers inside it), and counts it when it returns `true`. Never
   * asked of any other status. If it throws, the error is logged and the
   * answer is not counted. Default: no `404` counts, since an app's own
   * `404` for a missing record must never ban the client asking.
   */
  readonly routeNotFound?:
    boolean | ((request: Request, response: Response) => boolean);
  /**
   * The inline CAPTCHA gate (the policy's `captcha` rules). A plain
   * `Bun.serve` has no parsed body, so only the policy's header is read,
   * unless `body: true`: a clone of a form or JSON body of at most 16 KiB is
   * read for the provider's field and the JSON field too (the request's own
   * body is left for the handler).
   */
  readonly captcha?: {
    /** Read a form or JSON body's clone for the token. Default `false`. */
    readonly body?: boolean;
  };
}

/** The longest a `delay` decision holds a request, in milliseconds. */
const MAX_DELAY_MS = 2_000;

/**
 * Wraps a `Bun.serve` `fetch` handler with the engine: every request is
 * decided before the handler sees it. A refusal is answered here
 * (problem+json, an HTML page, or `renderBlock`'s answer); `drop` closes the
 * connection with no answer; everything else reaches `fetch`. When the
 * engine throws, the request goes through (or gets `503` with
 * `failClosedOnEngineError`) and the error is logged.
 *
 * @param security The engine, from `createSecurity()`.
 * @param fetch    The handler to protect.
 * @param options  Trust and answers; see {@link WithSecurityOptions}.
 */
export function withSecurity<
  TServer extends RequestIpServer,
  TResult extends Response | undefined | void,
>(
  security: Security<Request>,
  fetch: (request: Request, server: TServer) => TResult | Promise<TResult>,
  options: WithSecurityOptions = {},
): (
  request: Request,
  server: TServer,
) => Response | TResult | Promise<Response | TResult> {
  const logger: Logger = resolveLogger(
    options.logger,
    createLogger({ name: "bun-security" }),
  );

  if (policyInternals(security.policy).serviceCertificates.size > 0) {
    logger.warn(
      "@bunnery/security: withSecurity() has no client certificate to read on a plain Bun.serve, so the policy's service certificates never match: recognise those services by their tokens, or serve through installSecurity() or securityMiddleware() on @bunnery/common",
    );
  }

  /** The request's profile, from the option. */
  const profileOf = (request: Request): string | undefined => {
    const profile = options.profile?.(request);
    return typeof profile === "string" && profile !== "" ? profile : undefined;
  };

  /** The facts of `request`, with `identity`. */
  const factsOf = (
    request: Request,
    server: TServer,
    identity: SecurityIdentity | undefined,
  ) =>
    requestFacts(request, {
      peer: server.requestIP(request)?.address ?? "",
      ...(options.trustProxy === undefined
        ? {}
        : { trustProxy: options.trustProxy }),
      ...(options.clientIpHeader === undefined
        ? {}
        : { clientIpHeader: options.clientIpHeader }),
      ...(identity === undefined ? {} : { identity }),
      ...(profileOf(request) === undefined
        ? {}
        : { profile: profileOf(request) }),
    });

  /** The engine failed: let the request through, or refuse it with `503`. */
  const engineFailed = (
    error: Error,
    request: Request,
    server: TServer,
  ): Response | TResult | Promise<Response | TResult> => {
    logger.error(
      "@bunnery/security: the engine threw; the request was not checked",
      { error },
    );
    if (options.failClosedOnEngineError) {
      return refusalResponse(
        {
          action: "block",
          status: 503,
          code: "unavailable",
          retryAfter: 1,
          hits: [],
          tags: [],
          risk: 0,
          subject: {},
        },
        request,
      );
    }
    return fetch(request, server);
  };

  /** Whether the handler's `404` answer is a route-not-found, by the `routeNotFound` option. */
  const isRouteNotFound = (request: Request, response: Response): boolean => {
    const option = options.routeNotFound;
    if (typeof option !== "function") return option === true;
    try {
      return option(request, response) === true;
    } catch (error) {
      logger.error(
        "@bunnery/security: routeNotFound threw; the 404 was not counted as route-not-found",
        { error },
      );
      return false;
    }
  };

  /** The refusal `render` gives `decision`, or the default when it throws. */
  const refuse = async (
    render: NonNullable<WithSecurityOptions["renderBlock"]>,
    decision: Decision,
    request: Request,
  ): Promise<Response> => {
    try {
      return await render(decision, request);
    } catch (error) {
      logger.error(
        "@bunnery/security: renderBlock threw; sent the default refusal",
        { error },
      );
      return refusalResponse(decision, request);
    }
  };

  /**
   * Runs the handler for an admitted request, then reports how it ended
   * (layer L14): the answer's status, `500` when the handler threw, `0`
   * when it answered nothing (an upgrade). `complete()` gives back the
   * request's in-flight slot and counts outcome events; its errors are
   * logged, never thrown. While the handler runs, `requestSecurity()`
   * (`./http`) answers the facts and decision for the request; the state
   * is forgotten once the answer is reported.
   */
  const serve = (
    facts: RequestFacts,
    decision: Decision,
    request: Request,
    server: TServer,
    check?: CaptchaCheck,
  ): Response | TResult | Promise<Response | TResult> => {
    const state = createState(request, security);
    state.facts = facts;
    state.early = decision;
    state.captcha = check;
    if (facts.profile !== undefined) {
      // No route marks it here: the option named it, and no route takes
      // cross-site requests on purpose (there is no CSRF check to waive).
      state.profile = { name: facts.profile, crossSite: false };
    }
    const done = <TAnswer>(status: number, answer?: TAnswer): void => {
      // Asked before the state goes, so requestSecurity() answers inside it.
      const routeNotFound =
        status === 404 && answer instanceof Response
          ? isRouteNotFound(request, answer)
          : false;
      releaseState(request, state);
      try {
        const hits = security.complete(facts, decision, {
          status,
          routeNotFound,
        });
        if (isThenable(hits)) {
          Promise.resolve(hits).catch((error: unknown) => {
            logger.error("@bunnery/security: complete() failed", { error });
          });
        }
      } catch (error) {
        logger.error("@bunnery/security: complete() failed", { error });
      }
    };
    let result: TResult | Promise<TResult>;
    try {
      result = fetch(request, server);
    } catch (error) {
      done(500);
      throw error;
    }
    // A login's success (signalled, or inferred by done()) issues a device cookie.
    const withDevice = (answer: TResult): TResult | Response => {
      const cookie = security.deviceCookie(facts);
      if (cookie === undefined || !(answer instanceof Response)) return answer;
      try {
        answer.headers.append("set-cookie", cookie);
        return answer;
      } catch {
        // Immutable headers (a fetched response): a copy carries the cookie.
        const copy = new Response(answer.body, answer);
        copy.headers.append("set-cookie", cookie);
        return copy;
      }
    };
    if (isThenable(result)) {
      return Promise.resolve(result).then(
        (answer) => {
          done(statusOf(answer), answer);
          return withDevice(answer);
        },
        (error: unknown) => {
          done(500);
          throw error;
        },
      );
    }
    done(statusOf(result), result);
    return withDevice(result);
  };

  /** Acts on a CAPTCHA check: the handler, or the refusal (giving the in-flight slot back). */
  const afterCaptcha = (
    check: CaptchaCheck,
    facts: RequestFacts,
    decision: Decision,
    request: Request,
    server: TServer,
  ): Response | TResult | Promise<Response | TResult> => {
    if (check.problem !== undefined) {
      completeQuietly(security, facts, decision, check.problem.status, logger);
      return captchaResponse(check.problem);
    }
    if (check.cookie === undefined)
      return serve(facts, decision, request, server, check);
    const cookie = check.cookie;
    const result = serve(facts, decision, request, server, check);
    return isThenable(result)
      ? Promise.resolve(result).then((answer) => withCookie(answer, cookie))
      : withCookie(result, cookie);
  };

  /** The CAPTCHA gate, then the handler, for an admitted request. */
  const gated = (
    facts: RequestFacts,
    decision: Decision,
    request: Request,
    server: TServer,
  ): Response | TResult | Promise<Response | TResult> => {
    if (security.captcha === undefined)
      return serve(facts, decision, request, server);
    const run = (fields: Unchecked<string> | undefined) => {
      const check = security.checkCaptcha(
        facts,
        request,
        tokenReader(request.headers, fields),
        decision,
      );
      return isThenable(check)
        ? Promise.resolve(check).then((c) =>
            afterCaptcha(c, facts, decision, request, server),
          )
        : afterCaptcha(check, facts, decision, request, server);
    };
    return options.captcha?.body === true
      ? bodyFields(request).then(run)
      : run(undefined);
  };

  /** Acts on a decision. */
  const act = (
    facts: RequestFacts,
    decision: Decision,
    request: Request,
    server: TServer,
  ): Response | TResult | Promise<Response | TResult> => {
    if (decision.action === "drop") {
      return dropResponse();
    }
    const flow = security.challenge;
    if (isChallengeAnswer(flow, decision, request)) {
      const answered = answerChallenge(security, flow, request, facts, logger);
      if (refuses(decision.action)) return answered;
      // An admitted request took an in-flight slot: give it back.
      return answered.then((response) => {
        completeQuietly(security, facts, decision, response.status, logger);
        return response;
      });
    }
    const challenged = challengeResponse(
      flow,
      decision,
      request,
      facts,
      logger,
    );
    if (challenged !== undefined) return challenged;
    if (refuses(decision.action)) {
      const render = options.renderBlock;
      return render
        ? refuse(render, decision, request)
        : refusalResponse(decision, request);
    }
    if (
      decision.action === "delay" &&
      decision.delayMs !== undefined &&
      decision.delayMs > 0
    ) {
      return Bun.sleep(Math.min(decision.delayMs, MAX_DELAY_MS)).then(() =>
        gated(facts, decision, request, server),
      );
    }
    return gated(facts, decision, request, server);
  };

  /** Evaluates `facts` as a tracked request: the facts with their decision. */
  const decide = (
    facts: RequestFacts,
  ):
    | readonly [RequestFacts, Decision]
    | Promise<readonly [RequestFacts, Decision]> => {
    const decision = security.evaluate(facts, { track: true });
    return isThenable(decision)
      ? Promise.resolve(decision).then((d) => [facts, d] as const)
      : ([facts, decision] as const);
  };

  return (request, server) => {
    let outcome:
      | readonly [RequestFacts, Decision]
      | Promise<readonly [RequestFacts, Decision]>;
    try {
      const identity = security.identify(request);
      outcome = isThenable(identity)
        ? Promise.resolve(identity).then((resolved) =>
            decide(factsOf(request, server, resolved)),
          )
        : decide(factsOf(request, server, identity));
    } catch (error) {
      return engineFailed(readError(error), request, server);
    }
    if (isThenable(outcome)) {
      return Promise.resolve(outcome).then(
        ([facts, decision]) => act(facts, decision, request, server),
        (error: unknown) => engineFailed(readError(error), request, server),
      );
    }
    return act(outcome[0], outcome[1], request, server);
  };
}

/** The status of a handler's answer; `0` for none (an upgrade). */
function statusOf<TAnswer>(answer: TAnswer): number {
  return answer instanceof Response ? answer.status : 0;
}

/** Options for {@link hardenServe}. */
export interface HardenServeOptions {
  /**
   * Whether this is production, where `development` must be off. Default:
   * `process.env.NODE_ENV === "production"`, read when `hardenServe` runs.
   */
  readonly production?: boolean;
}

/** `hardenServe`'s idle timeout, in seconds: Bun's own default, stated. */
export const DEFAULT_IDLE_TIMEOUT_SECONDS = 10;

/** `hardenServe`'s request body cap, in bytes: 1 MiB. */
export const DEFAULT_MAX_REQUEST_BODY_SIZE = 1024 * 1024;

/** The `Bun.serve` options `hardenServe` reads and sets. */
export interface HardenableServeOptions {
  /** Seconds a connection may sit idle before Bun closes it: 1 to 255. */
  idleTimeout?: number;
  /** The largest request body Bun reads, in bytes. */
  maxRequestBodySize?: number;
  /** Bun's development mode (detailed error pages): `true`, `false` or its settings object. */
  development?: boolean | object;
}

/**
 * `Bun.serve` options with the listener's own limits set:
 * `idleTimeout` (default {@link DEFAULT_IDLE_TIMEOUT_SECONDS}, so a client
 * that opens a connection and goes quiet is closed) and
 * `maxRequestBodySize` (default {@link DEFAULT_MAX_REQUEST_BODY_SIZE}),
 * keeping values the options already set once they pass the checks.
 * Throws @bunnery/common's `ConfigError` for an `idleTimeout` of `0` (no
 * timeout) or outside Bun's 1–255 seconds, a body size that is not a
 * positive whole number, and `development` left on in production.
 *
 * @example
 * ```ts
 * Bun.serve(hardenServe({ port: 443, fetch: withSecurity(security, app) }));
 * ```
 */
export function hardenServe<T extends object>(
  options: T,
  settings: HardenServeOptions = {},
): T & { idleTimeout: number; maxRequestBodySize: number } {
  // `T` is the caller's own options type, so Bun.serve still infers from it;
  // these three fields are read through a view of it.
  const view: HardenableServeOptions = options;
  const idleTimeout = view.idleTimeout ?? DEFAULT_IDLE_TIMEOUT_SECONDS;
  if (!Number.isInteger(idleTimeout) || idleTimeout < 1 || idleTimeout > 255) {
    throw new ConfigError(
      `hardenServe(): idleTimeout must be a whole number of seconds from 1 to 255 (0 turns the timeout off, which leaves a quiet connection open for good); got ${String(idleTimeout)}`,
      { idleTimeout },
    );
  }
  const maxRequestBodySize =
    view.maxRequestBodySize ?? DEFAULT_MAX_REQUEST_BODY_SIZE;
  if (!Number.isSafeInteger(maxRequestBodySize) || maxRequestBodySize < 1) {
    throw new ConfigError(
      `hardenServe(): maxRequestBodySize must be a positive whole number of bytes; got ${String(maxRequestBodySize)}`,
      { maxRequestBodySize },
    );
  }
  const production =
    settings.production ?? process.env.NODE_ENV === "production";
  const development = view.development;
  if (production && development !== undefined && development !== false) {
    throw new ConfigError(
      "hardenServe(): development is on under NODE_ENV=production; it serves detailed error pages. Remove it or set it to false.",
    );
  }
  return { ...options, idleTimeout, maxRequestBodySize };
}
