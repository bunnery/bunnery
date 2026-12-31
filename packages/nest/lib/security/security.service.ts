/**
 * `SecurityService`: @bunnery/security on @bunnery/nest's adapter (plan §3.5), in the
 * same three stages as @bunnery/common's `installSecurity` (plan §3.3):
 *
 * - **the early stage**, the adapter's before-read hook: layers L1 to L4,
 *   L6 and L8's honeypots, and the limits keyed on the address alone,
 *   before the body is read;
 * - **the route stage**, run by `SecurityGuard` (Nest's guards see the
 *   handler, so `@SecurityProfile()` and `@SkipSecurity()` work): the
 *   caller (`identify`), the limits keyed on it or the route, canaries, the
 *   CSRF check; on better-auth's routes, which answer ahead of Nest's
 *   guards, the same stage runs as a router handler `AuthModule` mounts
 *   ahead of better-auth (`securityRouteStage`);
 * - **the response stage**: a head middleware, registered while Nest
 *   builds the module (before Nest's body parsers, middleware and routes),
 *   marks route-not-found and puts a response transform on each response
 *   for the security headers and stack-trace scrubbing; an observing
 *   before-write hook reports the outcome to `complete()`.
 *
 * @bunnery/nest's before-write hooks may only refuse an answer, never change it,
 * so the headers and scrubbing ride on @bunnery/common's response transforms,
 * which every answer Nest writes on the request's response passes through
 * (a route's, Nest's not-found and exception answers).
 */
import { randomUUID } from "node:crypto";
import type {
  BeforeWriteContext,
  BunRequest,
  BunResponse,
  BunResponseTransformBody,
  BunRouter,
  Logger,
  LogValue,
  NextFunction,
  RouterMiddlewareHandler,
} from "@bunnery/common";
import type {
  CaptchaRequirement,
  CreateSecurityOptions,
  Decision,
  RequestFacts,
  Security,
  SecurityIdentity,
} from "@bunnery/security";
import type {
  CsrfGuard,
  CsrfOptions,
  RefusalOptions,
} from "@bunnery/security/http";
import type { SelfTestTrace } from "@bunnery/security/lib/http/state";
import type { ArgumentsHost } from "@nestjs/common";
import type { AbstractHttpAdapter } from "@nestjs/core";
import type { BunHttpAdapter } from "../BunHttpAdapter";
import type {
  SecurityModuleSettings,
  SecurityProfileMetadata,
  SecuritySource,
} from "./security.interface";
import { ConfigError, createLogger, resolveLogger } from "@bunnery/common";
import { createSecurity, requestFacts } from "@bunnery/security";
import { csrf, securityHeaders } from "@bunnery/security/http";
import { csrfDecision } from "@bunnery/security/lib/http/csrf";
import {
  completeWhenSent,
  ENGINE_FAILED,
  MAX_DELAY_MS,
  refusalFor,
  routeOf,
} from "@bunnery/security/lib/http/middleware";
import { carriesStack } from "@bunnery/security/lib/http/scrub";
import {
  answerChallenge,
  completeQuietly,
  isChallengeAnswer,
} from "@bunnery/security/lib/serve/challenge";
import { createState, stateOf } from "@bunnery/security/lib/http/state";
import { captchaResponse } from "@bunnery/security/lib/captcha/gate";
import { admittedWith, tokenReader } from "@bunnery/security/lib/serve/captcha";
import { readError } from "@bunnery/common/contract";
import { BaseExceptionFilter, HttpAdapterHost } from "@nestjs/core";
import { ExecutionContextHost } from "@nestjs/core/helpers/execution-context-host.js";
import { whenAdapter } from "../adapterHost";
import { challengeRefusal } from "./security.challenge";
import { isRouteStage } from "./security.constants";
import {
  SecurityCaptchaException,
  SecurityRefusalException,
} from "./security.exception";

/** The path of the self-test's request: answered by the head middleware, never routed. */
export const SECURITY_SELF_TEST_PATH = "/__bun-security/self-test";

/** The header that marks the self-test's request, with a token of the service's own. */
const SELF_TEST_HEADER = "x-bun-security-self-test";

/** A documentation address (RFC 5737) as the self-test's peer. */
const SELF_TEST_PEER = "192.0.2.1";

/** The error for a route that requires a CAPTCHA on an engine without providers. */
const NO_CAPTCHA_PROVIDERS =
  "@bunnery/nest: a route requires a CAPTCHA (@RequireCaptcha()), but the engine has no CAPTCHA providers: pass captcha: captchaProviders({ … }) to SecurityModule";

/** The actions that refuse a request. */
const REFUSING: ReadonlySet<string> = new Set([
  "challenge",
  "block",
  "ban",
  "drop",
]);

/** The module's options beside createSecurity's and the settings: `forRoot()` hands its whole options here. */
interface ModuleFlags {
  /** See `SecurityModuleOptions.globalGuard`. */
  readonly globalGuard?: boolean;
  /** See `SecurityModuleOptions.isGlobal`. */
  readonly isGlobal?: boolean;
}

/** The body types worth scanning for a stack trace: text, JSON, HTML, XML. */
const TEXTUAL =
  /^(?:text\/(?!event-stream)|application\/(?:[\w.+-]+\+)?(?:json|xml))/i;

/** Whether `request` asks for a WebSocket upgrade. */
function isUpgrade(request: Request): boolean {
  return request.headers.get("upgrade")?.toLowerCase() === "websocket";
}

/** The text of a buffered body, when it is text or bytes. */
function bodyText(
  body: BunResponseTransformBody | undefined,
): string | undefined {
  if (typeof body === "string") return body;
  if (body === undefined || body instanceof Blob) return undefined;
  const bytes =
    body instanceof ArrayBuffer || body instanceof SharedArrayBuffer
      ? new Uint8Array(body)
      : new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  return new TextDecoder().decode(bytes);
}

/** The bare problem+json a scrubbed answer becomes. */
function scrubbed(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.set("content-type", "application/problem+json");
  headers.set("cache-control", "no-store");
  const status = response.status;
  return new Response(
    JSON.stringify({
      type: "about:blank",
      title: status === 503 ? "Service Unavailable" : "Internal Server Error",
      status,
      code: "internal_error",
    }),
    { status, headers },
  );
}

/**
 * The route stage as a router handler, for a mount Nest's guards never reach.
 * Set by {@link SecurityService}'s static block, which can reach its private
 * members, so the class gains no public member for it.
 */
let mountStageOf: (service: SecurityService) => RouterMiddlewareHandler;

/** Whether `value` is Nest's holder of the application's HTTP adapter. */
function isAdapterHost(
  value: unknown,
): value is HttpAdapterHost<AbstractHttpAdapter> {
  return value instanceof HttpAdapterHost;
}

/**
 * `value` as @bunnery/nest's adapter, recognised by its before-read hook (so
 * a second copy of the package still counts); a `ConfigError` for anything
 * else.
 */
function readAdapter(value: unknown): BunHttpAdapter {
  if (!isBunAdapter(value)) {
    throw new ConfigError(
      "SecurityModule needs @bunnery/nest's BunHttpAdapter as the application's HTTP adapter",
    );
  }
  return value;
}

/** Whether `value` has @bunnery/nest's adapter's before-read hook. */
function isBunAdapter(value: unknown): value is BunHttpAdapter {
  return (
    typeof value === "object" &&
    value !== null &&
    "addBeforeReadHook" in value &&
    typeof value.addBeforeReadHook === "function"
  );
}

/**
 * The check `SecurityModule` runs at `onModuleInit`, set by
 * {@link SecurityService}'s static block like {@link mountStageOf}.
 */
let servedOf: (service: SecurityService) => () => void;

/**
 * Throws the `ConfigError` of an application that is not served by
 * `BunHttpAdapter`, once Nest has set its adapter (or never did), for a
 * service built over Nest's `HttpAdapterHost`.
 */
export function assertSecurityServed(service: SecurityService): void {
  servedOf(service)();
}

/**
 * The route stage as a router handler, for a mount that answers ahead of
 * Nest's guards: `SecurityModule` provides it as `SECURITY_ROUTE_STAGE`, and
 * `AuthModule` puts it on better-auth's base path, after its own handlers
 * (decryption among them) and before better-auth. It decides as
 * `SecurityGuard` does, with the matched route's key and its
 * `securityProfile()` marker (`authSignInProfiles`' router) in place of a
 * handler's metadata, and a refusal is answered as Nest's exception layer
 * answers `SecurityGuard`'s.
 */
export function securityRouteStage(
  service: SecurityService,
): RouterMiddlewareHandler {
  return mountStageOf(service);
}

/**
 * Nest's own host over an HTTP request, as its router builds one, which
 * refuses to be read as an rpc or ws host.
 */
class HttpHost extends ExecutionContextHost {
  /** Throws: this host is http. */
  override switchToRpc(): never {
    throw new TypeError("not an RPC context");
  }

  /** Throws: this host is http. */
  override switchToWs(): never {
    throw new TypeError("not a WebSocket context");
  }
}

/** The `ArgumentsHost` of an HTTP request outside Nest's router, for Nest's exception filter. */
function httpHost(
  req: BunRequest,
  res: BunResponse,
  next: NextFunction,
): ArgumentsHost {
  const host = new HttpHost([req, res, next]);
  host.setType("http");
  return host;
}

/** The engine of `source` and whether this service made it (and so closes it). */
function engineOf(source: SecuritySource & SecurityModuleSettings): {
  security: Security<BunRequest>;
  owned: boolean;
} {
  if (typeof source !== "object" || source === null) {
    throw new ConfigError(
      "SecurityModule: the options must be createSecurity's options or `{ security }`",
    );
  }
  if ("security" in source) {
    if ("policy" in source) {
      throw new ConfigError(
        "SecurityModule: pass either `security` (an engine made elsewhere) or createSecurity's options with a `policy`, not both",
      );
    }
    return { security: source.security, owned: false };
  }
  // The settings' keys, which are not createSecurity's.
  const all: CreateSecurityOptions<BunRequest> &
    SecurityModuleSettings &
    ModuleFlags = source;
  const {
    headers: _headers,
    csrf: _csrf,
    scrub: _scrub,
    selfTest: _selfTest,
    renderBlock: _renderBlock,
    failClosedOnEngineError: _failClosedOnEngineError,
    globalGuard: _globalGuard,
    isGlobal: _isGlobal,
    partners: _partners,
    ...options
  } = all;
  return { security: createSecurity(options), owned: true };
}

/** The CSRF guard of `option`, or none. */
function guardOf(
  option: CsrfOptions | CsrfGuard | false | undefined,
): CsrfGuard | undefined {
  if (option === false) return undefined;
  if (typeof option === "function") return option;
  return csrf(option ?? {});
}

/**
 * The engine on the adapter: its hooks, the route stage `SecurityGuard`
 * runs, and the boot self-test. Built by `SecurityModule` while Nest builds
 * the application, so its head middleware runs ahead of everything Nest
 * registers later. Given Nest's `HttpAdapterHost` before the host has an
 * adapter (a module `Test.createTestingModule()` compiled), it installs its
 * hooks when `createNestApplication(adapter)` sets one, which is still ahead
 * of Nest's body parsers, middleware and routes.
 */
export class SecurityService {
  static {
    mountStageOf = (service) => service.#mountStage;
    servedOf = (service) => service.#served;
  }

  /** The engine. */
  readonly security: Security<BunRequest>;
  /** Whether this service made the engine, and so closes it. */
  readonly #owned: boolean;
  /** The settings. */
  readonly #settings: SecurityModuleSettings & RefusalOptions;
  /** The adapter, once the application has one. */
  #adapter: BunHttpAdapter | undefined;
  /** Throws, at `onModuleInit`, when the hooks could not be installed. */
  readonly #served: () => void;
  /** Where errors and refusals are logged. */
  readonly #logger: Logger;
  /** The CSRF guard, if on. */
  readonly #csrf: CsrfGuard | undefined;
  /** The security headers hook, if on. */
  readonly #headers: ReturnType<typeof securityHeaders> | undefined;
  /** Whether stack traces are scrubbed. */
  readonly #scrub: boolean;
  /** The self-test request's token. */
  readonly #token = randomUUID();
  /** The self-test request's trace, once the early stage saw it. */
  #selfTestTrace: SelfTestTrace | undefined;
  /** Whether the hooks are installed. */
  #active = true;
  /** Removes the adapter hooks. */
  readonly #removers: (() => void)[] = [];

  constructor(
    /** Where the engine comes from, and the settings. */
    source: SecuritySource & SecurityModuleSettings,
    /**
     * The application's adapter, @bunnery/nest's `BunHttpAdapter`, or Nest's
     * `HttpAdapterHost`, whose adapter is used as soon as it has one.
     * Anything else is refused with a `ConfigError`.
     */
    adapter: LogValue,
  ) {
    const { security, owned } = engineOf(source);
    this.security = security;
    this.#owned = owned;
    this.#settings = source;
    this.#logger = resolveLogger(
      source.logger,
      createLogger({ name: "bun-security" }),
    );
    this.#csrf = guardOf(source.csrf);
    this.#headers =
      source.headers === false
        ? undefined
        : securityHeaders(source.headers ?? {});
    const scrub = source.scrub ?? "production";
    this.#scrub =
      scrub === "always" ||
      (scrub === "production" && Bun.env.NODE_ENV === "production");
    if (isAdapterHost(adapter)) {
      this.#served = whenAdapter(adapter, (found) =>
        this.#bind(readAdapter(found)),
      );
    } else {
      this.#bind(readAdapter(adapter));
      this.#served = () => undefined;
    }
  }

  /** Takes `adapter` as the application's, and installs the hooks on it. */
  #bind(adapter: BunHttpAdapter): void {
    this.#adapter = adapter;
    this.#install(adapter);
  }

  /** The adapter; a `ConfigError` before the application has one. */
  get #bound(): BunHttpAdapter {
    const adapter = this.#adapter;
    if (adapter === undefined) {
      throw new ConfigError(
        "SecurityModule needs @bunnery/nest's BunHttpAdapter as the application's HTTP adapter",
      );
    }
    return adapter;
  }

  /** The router the adapter routes with. */
  get #router(): BunRouter {
    return this.#bound.getInstance();
  }

  /** The early stage's facts for `request`. */
  #factsOf(request: Request, peer: string): RequestFacts {
    const router = this.#router;
    const trustProxy = router.trustProxy;
    const clientIpHeader = router.clientIpHeader;
    return requestFacts(request, {
      peer,
      ...(trustProxy === undefined ? {} : { trustProxy }),
      ...(clientIpHeader === undefined ? {} : { clientIpHeader }),
    });
  }

  /** A refusal answered in the early stage, with the security headers on it. */
  #earlyRefusal(
    request: Request,
    decision: Decision,
    facts?: RequestFacts,
  ): Response | Promise<Response> {
    const withHeaders = (response: Response): Response => {
      void this.#headers?.({
        phase: "early",
        request,
        req: undefined,
        res: undefined,
        response,
      });
      return response;
    };
    // A challenge, when the engine has a challenge flow (layers.md L10.2).
    const answer = refusalFor(this.#settings, this.#logger, decision, request, {
      flow: this.security.challenge,
      facts,
    });
    return answer instanceof Promise
      ? answer.then(withHeaders)
      : withHeaders(answer);
  }

  /** Installs the before-read hook, the head middleware and the before-write observer. */
  #install(adapter: BunHttpAdapter): void {
    const security = this.security;

    this.#removers.push(
      adapter.addBeforeReadHook((request, server) => {
        if (!this.#active) return undefined;
        let facts: RequestFacts;
        let decided: Decision | Promise<Decision>;
        try {
          facts = this.#factsOf(
            request,
            server.requestIP(request)?.address ?? "",
          );
          if (request.headers.get(SELF_TEST_HEADER) === this.#token) {
            return this.#selfTestEarly(request, facts);
          }
          // An upgrade's socket outlives any answer, so it takes no slot.
          decided = security.evaluate(facts, {
            track: !isUpgrade(request),
            stage: "early",
          });
        } catch (error) {
          return this.#earlyFailed(request, readError(error));
        }
        const act = (
          decision: Decision,
        ): Response | undefined | Promise<Response | undefined> => {
          const flow = security.challenge;
          if (isChallengeAnswer(flow, decision, request)) {
            // An answer to a challenge, taken before the body is read; an
            // admitted one gives its in-flight slot back once answered.
            const answered = answerChallenge(
              security,
              flow,
              request,
              facts,
              this.#logger,
            );
            return REFUSING.has(decision.action)
              ? answered
              : answered.then((response) => {
                  completeQuietly(
                    security,
                    facts,
                    decision,
                    response.status,
                    this.#logger,
                  );
                  return response;
                });
          }
          if (REFUSING.has(decision.action)) {
            return this.#earlyRefusal(request, decision, facts);
          }
          const state = createState(request, security);
          state.facts = facts;
          state.early = decision;
          if (decision.action === "delay" && (decision.delayMs ?? 0) > 0) {
            return Bun.sleep(
              Math.min(decision.delayMs ?? 0, MAX_DELAY_MS),
            ).then(() => undefined);
          }
          return undefined;
        };
        return decided instanceof Promise
          ? decided.then(act, (error: unknown) =>
              this.#earlyFailed(request, readError(error)),
            )
          : act(decided);
      }),
    );

    // The head middleware: registered now, while Nest builds the module, so
    // it runs ahead of Nest's body parsers, middleware and routes.
    adapter.use(this.#head);

    this.#removers.push(
      adapter.addBeforeWriteHook((context) => {
        if (!this.#active) return;
        const state = stateOf(context.request.request);
        if (state === undefined) return;
        if (state.selfTest !== undefined) {
          state.selfTest.write = true;
          return;
        }
        if (!state.completed) {
          completeWhenSent(
            state,
            context.response,
            context.status,
            this.#logger,
          );
        }
      }),
    );
  }

  /**
   * The head middleware: registered while Nest builds the module, so it runs
   * ahead of Nest's body parsers, middleware and routes. It answers the
   * self-test, marks route-not-found, puts the response stage on the
   * response, and runs the route stage for a router mounted on the adapter.
   */
  readonly #head: RouterMiddlewareHandler = (req, res, next) => {
    if (!this.#active) {
      next();
      return undefined;
    }
    const state = stateOf(req.request);
    const trace = state?.selfTest;
    if (trace !== undefined) {
      trace.route = true;
      res.status(204).setHeader(SELF_TEST_HEADER, "ok");
      void res.end();
      return undefined;
    }
    if (state !== undefined) {
      state.routeMatched = routeOf(this.#router, req) !== undefined;
    }
    if (this.#headers !== undefined || this.#scrub) {
      res.addResponseTransform({
        transform: (native, { body }) =>
          this.#transform(req, res, native, body),
      });
    }
    // Nest's guards never see a route of a router mounted on the adapter
    // (the jobs API, a UI, the app's own routers), so its route stage
    // runs here; a controller's route is left to SecurityGuard, and a
    // request is decided once either way.
    if (servedByMountedRouter(this.#router, req)) {
      return this.#mountStage(req, res, next);
    }
    next();
    return undefined;
  };

  /** The response stage on one native response: scrubbing, then the headers. */
  #transform(
    req: BunRequest,
    res: BunResponse,
    native: Response,
    body: BunResponseTransformBody | undefined,
  ): Response {
    let response = native;
    if (
      this.#scrub &&
      native.status >= 500 &&
      TEXTUAL.test(native.headers.get("content-type") ?? "")
    ) {
      const text = bodyText(body);
      if (text !== undefined && carriesStack(text)) {
        this.#logger.warn(
          "@bunnery/security: a 5xx answer carried a stack trace; scrubbed",
          { status: native.status, method: req.method, path: req.path },
        );
        response = scrubbed(native);
      }
    }
    if (this.#headers !== undefined) {
      const context: BeforeWriteContext = {
        phase: "response",
        request: req.request,
        req,
        res,
        response,
      };
      void this.#headers(context);
    }
    return response;
  }

  /** The engine failed in the early stage: read on unchecked, or refuse with `503`. */
  #earlyFailed(
    request: Request,
    error: Error,
  ): Response | undefined | Promise<Response> {
    this.#logger.error(
      "@bunnery/security: the engine threw; the request was not checked",
      { error },
    );
    return this.#settings.failClosedOnEngineError
      ? this.#earlyRefusal(request, ENGINE_FAILED)
      : undefined;
  }

  /** The self-test's request in the early stage: explained, never counted. */
  #selfTestEarly(
    request: Request,
    facts: RequestFacts,
  ): Promise<undefined> | undefined {
    const state = createState(request, this.security);
    const trace: SelfTestTrace = {
      early: true,
      route: false,
      write: false,
      throttle: false,
      error: undefined,
    };
    state.selfTest = trace;
    this.#selfTestTrace = trace;
    try {
      const explained = this.security.explain(facts);
      if (explained instanceof Promise) {
        return explained.then(
          () => undefined,
          (error: unknown) => {
            trace.error = readThrown(error);
            return undefined;
          },
        );
      }
    } catch (error) {
      trace.error = readThrown(error);
    }
    return undefined;
  }

  /**
   * The route stage, as `SecurityGuard` runs it for one request: `true`
   * to let it through, or a `SecurityRefusalException` thrown. `profile`
   * and `skip` are the route's `@SecurityProfile()` and `@SkipSecurity()`.
   */
  async routeStage(
    req: BunRequest,
    res: BunResponse,
    profile: SecurityProfileMetadata | undefined,
    skip: readonly string[] | undefined,
  ): Promise<boolean> {
    const route = req.route;
    return await this.#decide(
      req,
      res,
      profile,
      skip,
      route
        ? `${(typeof route.method === "string" && route.method !== "" ? route.method : req.method).toUpperCase()} ${route.path}`
        : undefined,
    );
  }

  /**
   * The route stage for one request, keyed on `routeKey` when it has one.
   * A request this stage has decided already passes: better-auth's, decided
   * on its mount, is never counted a second time by `SecurityGuard`.
   */
  async #decide(
    req: BunRequest,
    res: BunResponse,
    profile: SecurityProfileMetadata | undefined,
    skip: readonly string[] | undefined,
    routeKey: string | undefined,
  ): Promise<boolean> {
    if (!this.#active) return true;
    const request = req.request;
    const state = stateOf(request) ?? createState(request, this.security);
    if (state.security === this.security && state.route !== undefined) {
      return true;
    }
    if (profile !== undefined) state.profile = profile;
    if (skip !== undefined && skip.length === 0) return true;
    // The early stage decided an admitted request; one it could not check
    // (the engine failed) is evaluated in full here.
    const staged = state.early !== undefined;
    let decision: Decision;
    try {
      const base =
        state.facts ?? this.#factsOf(request, req.socketAddress?.address ?? "");
      const identity: SecurityIdentity | undefined =
        await this.security.identify(req);
      const facts: RequestFacts = {
        ...base,
        ...(routeKey === undefined ? {} : { routeKey }),
        ...(identity === undefined ? {} : { identity }),
        // The route's profile names a sensitive endpoint (layers.md L11).
        ...(profile === undefined ? {} : { profile: profile.name }),
      };
      state.routeFacts = facts;
      decision = await this.security.evaluate(
        facts,
        staged ? { stage: "route" } : {},
      );
    } catch (error) {
      this.#logger.error(
        "@bunnery/security: the engine threw; the request was not checked",
        { error },
      );
      if (this.#settings.failClosedOnEngineError) {
        this.#refuse(res, ENGINE_FAILED);
      }
      return true;
    }
    state.route = decision;
    if (REFUSING.has(decision.action) && !skipped(decision, skip)) {
      this.#refuse(res, decision);
    }
    if (decision.action === "delay" && (decision.delayMs ?? 0) > 0) {
      await Bun.sleep(Math.min(decision.delayMs ?? 0, MAX_DELAY_MS));
    }
    if (this.#csrf !== undefined && !(skip?.includes("csrf") ?? false)) {
      const refusal = this.#csrf.check(req, profile?.crossSite === true);
      if (refusal !== undefined) this.#refuse(res, csrfDecision(refusal));
    }
    return true;
  }

  /**
   * The CAPTCHA check, as `SecurityGuard` runs it once the route stage
   * admitted the request: the policy's CAPTCHA rules, a `captcha` decision
   * and the route's `required` (its `@RequireCaptcha()`), with the token
   * read from the header, then the body Nest parsed (a deferred body is
   * not read). A refusal is sent here, its headers with it, and thrown as
   * a `SecurityCaptchaException`; a remembered pass's cookie is set. A
   * request the route stage did not decide (skipped, already checked)
   * passes. A route that requires a CAPTCHA on an engine without
   * providers throws a `ConfigError`.
   */
  async captchaStage(
    req: BunRequest,
    res: BunResponse,
    required: CaptchaRequirement | undefined,
  ): Promise<boolean> {
    if (!this.#active) return true;
    const state = stateOf(req.request);
    if (state?.security !== this.security || state.captcha !== undefined) {
      return true;
    }
    const facts = state.routeFacts;
    if (facts === undefined) return true;
    if (this.security.captcha === undefined) {
      if (required === undefined) return true;
      throw new ConfigError(NO_CAPTCHA_PROVIDERS);
    }
    const check = await this.security.checkCaptcha(
      facts,
      req.request,
      tokenReader(req.headersObj, req.hasDeferredBody ? undefined : req.body),
      admittedWith(state.early, state.route),
      required,
    );
    state.captcha = check;
    if (check.problem !== undefined) {
      const answer = captchaResponse(check.problem);
      answer.headers.forEach((value, name) => {
        res.setHeader(name, value);
      });
      // Sent here, so no exception filter reshapes the code a widget acts on.
      void res.status(answer.status).send(await answer.text());
      throw new SecurityCaptchaException(check);
    }
    if (check.cookie !== undefined) res.append("set-cookie", check.cookie);
    return true;
  }

  /**
   * The route stage on a mount ahead of Nest's guards (see
   * {@link securityRouteStage}): a refusal is answered by Nest's own
   * exception filter, as `SecurityGuard`'s is on a route, with the same
   * status, body and headers.
   */
  readonly #mountStage: RouterMiddlewareHandler = (req, res, next) => {
    if (!this.#active) {
      next();
      return undefined;
    }
    const found = routeOf(this.#router, req);
    return this.#decide(req, res, found?.profile, undefined, found?.key)
      .then(() => this.captchaStage(req, res, found?.required))
      .then(
        () => next(),
        async (error: unknown) => {
          // The CAPTCHA refusal was sent already.
          if (error instanceof SecurityCaptchaException) return;
          if (!(error instanceof SecurityRefusalException)) {
            next(error);
            return;
          }
          // A challenge is answered with the flow's page or descriptor.
          const refusal = await challengeRefusal(
            this.security,
            req,
            res,
            error,
          );
          // The adapter is Nest's application reference, as HttpAdapterHost
          // hands it to Nest's own filter (its `useStaticAssets` returns
          // @bunnery/common's router, not the `HttpServer` Nest's type names).
          const applicationRef: AbstractHttpAdapter = this.#bound;
          new BaseExceptionFilter(applicationRef).catch(
            refusal,
            httpHost(req, res, next),
          );
        },
      );
  };

  /** Throws the refusal, its `Retry-After` and `no-store` set on the response Nest answers on. */
  #refuse(res: BunResponse, decision: Decision): never {
    res.setHeader("cache-control", "no-store");
    if (decision.retryAfter !== undefined) {
      res.setHeader(
        "retry-after",
        String(Math.max(0, Math.ceil(decision.retryAfter))),
      );
    }
    throw new SecurityRefusalException(decision);
  }

  /**
   * The boot self-test's request: one marked request
   * through the adapter's socket-free `fetch()`, which the early stage, the
   * head middleware and the before-write observer must all see. Throws a
   * `ConfigError` naming what missed it.
   */
  async selfTest(): Promise<void> {
    const response = await this.#bound.fetch(SECURITY_SELF_TEST_PATH, {
      headers: { [SELF_TEST_HEADER]: this.#token },
      remoteAddress: SELF_TEST_PEER,
    });
    const trace = this.#selfTestTrace;
    const missing: string[] = [];
    if (trace?.early !== true) {
      missing.push(
        "the early stage (the adapter's before-read hook) did not see it",
      );
    }
    if (trace?.route !== true) {
      missing.push("the head middleware did not see it");
    }
    if (trace?.write !== true) {
      missing.push(
        "the outcome observer (the before-write hook) did not see its answer",
      );
    }
    if (response.headers.get(SELF_TEST_HEADER) !== "ok") {
      missing.push(
        `its answer was not the head middleware's (status ${response.status})`,
      );
    }
    if (trace?.error !== undefined) {
      missing.push("the engine threw while explaining it");
    }
    const ahead = this.#mountedAhead();
    if (ahead.length > 0) {
      missing.push(
        `the routes of a router mounted before SecurityModule was built skip its route stage (${ahead.join(", ")}): mount the router after NestFactory.create()`,
      );
    }
    if (missing.length > 0) {
      throw new ConfigError(
        `SecurityModule: the boot self-test failed: ${missing.join("; ")}`,
        trace?.error === undefined ? undefined : { error: trace.error },
      );
    }
  }

  /**
   * The mounts whose routes sit ahead of the head middleware: a router
   * mounted on the adapter before this service was built, whose requests
   * no route stage sees.
   */
  #mountedAhead(): string[] {
    const routes = this.#router.routes();
    const head = routes.findIndex((route) =>
      route.callbacks.includes(this.#head),
    );
    // The paths under a mount that runs the stage itself (better-auth's).
    const staged = routes
      .filter((route) => route.callbacks.some(isRouteStage))
      .map((route) => route.group)
      .filter((group) => typeof group === "string");
    const mounts = new Set<string>();
    for (const route of head < 0 ? [] : routes.slice(0, head)) {
      const path = route.path;
      if (
        route.isEndpoint === true &&
        (route.mountDepth ?? 0) > 0 &&
        typeof path === "string" &&
        !staged.some((prefix) => under(path, prefix))
      ) {
        mounts.add(`${methodLabel(route.method)} ${path}`);
      }
    }
    return [...mounts].slice(0, 5);
  }

  /** Takes the engine off the adapter, and closes it if this service made it. */
  close(): void {
    if (!this.#active) return;
    this.#active = false;
    for (const remove of this.#removers.splice(0)) remove();
    if (this.#owned) this.security.close();
  }
}

/**
 * Whether the first route handler matching `req` comes from a router mounted
 * on the adapter: Nest registers a controller's routes on the adapter
 * itself, while a mounted router's are flattened in through its mount.
 */
function servedByMountedRouter(router: BunRouter, req: BunRequest): boolean {
  const layers = router.getMatchedLayers({
    requestHost: req.host,
    requestMethod: req.method,
    requestUrl: req.originalUrl,
    requestPath: req.path,
  });
  const routes = router.routes();
  for (const layer of layers) {
    // A mount that runs the stage itself (better-auth's) decides there,
    // after its own handlers.
    if (isRouteStage(layer.callback)) return false;
  }
  for (const layer of layers) {
    if (!layer.isRouteHandler || layer.isErrorHandler) continue;
    return (routes[layer.routeIndex]?.mountDepth ?? 0) > 0;
  }
  return false;
}

/** Whether `path` is `prefix` or a path under it. */
/** A route's method or methods as a refusal names them, upper case; `ALL` for any. */
function methodLabel(
  method: string | readonly string[] | null | undefined,
): string {
  const named = typeof method === "string" ? method : (method ?? []).join(",");
  return named.toUpperCase() || "ALL";
}

function under(path: string, prefix: string): boolean {
  if (prefix === "" || prefix === "/") return true;
  const base = prefix.endsWith("/") ? prefix.slice(0, -1) : prefix;
  return path === base || path.startsWith(`${base}/`);
}

/** Whether every refusing hit of `decision` is one of the rules the route skips. */
function skipped(
  decision: Decision,
  skip: readonly string[] | undefined,
): boolean {
  if (skip === undefined || skip.length === 0) return false;
  const refusing = decision.hits.filter((hit) => REFUSING.has(hit.action));
  return (
    refusing.length > 0 && refusing.every((hit) => skip.includes(hit.rule))
  );
}

/** A thrown value as an `Error`: itself, or an `Error` with its text. */
function readThrown(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
