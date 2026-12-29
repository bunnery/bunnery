import { readError } from "@bunnery/contract/lib/readError";
import type {
  NoValidator,
  ReturnsChecked,
  WithoutReturns,
} from "./types/returnTyping";
import type { SocketAddress, WebSocketHandler } from "bun";
import type { X509Certificate } from "node:crypto";
import type { BunRequest } from "./BunRequest";
import type { BunResponse, BunResponseBody } from "./BunResponse";
import type { ValidatorMiddleware } from "./BunValidate";
import type { RouteDoc } from "./docs/routeDoc";
import type {
  BunWebSocket,
  WebSocketClientData,
  WebSocketCustomDataFn,
  WebSocketRouteOptions,
} from "./BunWebSocket";
import type { Logger, LoggerLike } from "./logging";
import type { TrustProxyOption } from "./trustProxy";
import type {
  OutboundDef,
  ResponseOutputMode,
  ResponseSchemas,
  ResponseValidationMode,
} from "./responseValidation";
import type {
  BunServer,
  NextFunction,
  RouterCallback,
  RouterErrorMiddlewareHandler,
  RouterHandler,
} from "./types/general";
import type { ThrottleHandler, ThrottleOptions } from "./throttle";
import type { ParamsDictionary } from "./types/routeParams";
import type {
  AllHandler,
  EmptyShape,
  MountedHandler,
} from "./types/routeTyping";
import type { PathSyntaxError, RoutePathPlan } from "./utils/expressPath";
import { Buffer } from "node:buffer";
import { join } from "node:path";
import { BunRequest as BunRequestClass } from "./BunRequest";
import {
  BunResponse as BunResponseClass,
  markResponseErrorPath,
  SocketFreeExchange,
  toFetchResponse,
} from "./BunResponse";
import { attachRouteDoc } from "./docs/routeDoc";
import { resolveLogger } from "./logging";
import { callErrorHandler } from "./requestFailure";
import { returnValueHint } from "./returnHint";
import { ConfigError } from "./errors";
import {
  isStrayReturn,
  returnsTableOf,
  returnsValue,
  returnValueWarning,
  sendReturnValue,
  unwrapReturnsHandler,
} from "./returnValues";
import { checkMaxForwardedHops, compileTrustProxy } from "./trustProxy";
import { responseBindingOf, readOutboundDef } from "./responseValidation";
import {
  bindThrottleLogger,
  isSkipThrottleMarker,
  isThrottleCallback,
  recordThrottlePipeline,
  toThrottleHandler,
} from "./throttle";
import {
  CAPTURE_OPTIONAL_WILDCARD,
  CAPTURE_PARAM,
  compileRoutePath,
} from "./utils/expressPath";
import { SOCKET_FREE } from "./utils/general";
import {
  isArray,
  isFunction,
  isNull,
  isNumeric,
  isObject,
  isString,
  isUndefined,
  keys,
  lastIndexOf,
  orderBy,
} from "./utils/native";
import { isDeferredBodyReader } from "./utils/deferredBody";
import { mountHookOf } from "./utils/wsUpgrade";
import { copyParams, markWildcards, NO_PARAMS } from "./utils/params";
import { loadNet } from "./utils/lazyDeps";
import { FifoCache } from "./utils/routeIndex";
import type { RouteTreeMatches } from "./utils/routeTree";
import { literalPath, RouteTree } from "./utils/routeTree";
import { BunViews } from "./views";

import type { matchedRoute, RouteCallback } from "./utils/route";
import { nullRecord } from "./utils/nullRecord";
import type { Thrown } from "./utils/thrown";
import { isNativePromise, isPromiseLike } from "./utils/promiseLike";
import {
  isErrorCallback,
  isHandlerCallback,
  isRouteCallback,
  Route,
} from "./utils/route";

export type { matchedRoute } from "./utils/route";

/**
 * What the pipeline holds in error mode: whatever a layer threw, rejected
 * with or passed to `next(x)`, as an error handler receives it.
 */

/** What a layer's callback returns, its promise's value awaited. */
type LayerResult = BunResponseBody | void;

export interface RouteMatchMethodOptionType {
  /** The request's host, as routes with a `host` pattern match it. */
  requestHost: string;
  /** The request method; `HEAD` also matches GET routes. */
  requestMethod: string;
  /** The request target (path, query, fragment), as `req.originalUrl`. */
  requestUrl: string;
  /**
   * The path alone (`req.path`), when the caller has it: spares splitting it
   * back out of {@link requestUrl}.
   */
  requestPath?: string;
}

/** A matched route handler passed to a custom route-specificity comparator. */
export interface RouteSpecificityEntry {
  /** The registered route. */
  route: Route;
  /** The match result (params/subdomains) for the current request. */
  matched: matchedRoute;
}

/**
 * Controls how competing **route handlers** (verb methods and `all`) are
 * ordered when several match the same request. Middleware registered with
 * `use` always keeps its registration order regardless of this option.
 *
 * - `false` (default) — keep registration order, exactly like Express.
 * - `true` — use BunRouter's built-in specificity ranking (static beats
 *   param, fewer params / more regexp constraints win).
 * - a comparator `(a, b) => number` — a custom rule; it is applied with a
 *   stable sort, so handlers it rates equal keep their registration order.
 */
export type RouteSpecificityOption =
  boolean | ((a: RouteSpecificityEntry, b: RouteSpecificityEntry) => number);

/**
 * A route paired with its callbacks.
 *
 * Not used by the router itself: the matched-pipeline cache stores
 * {@link MatchedLayer} arrays instead. It remains exported only so existing
 * imports keep compiling.
 *
 * @deprecated Use {@link MatchedLayer} (what {@link BunRouter.getMatchedLayers}
 *   returns) instead.
 */
export interface CachedRouteMatch {
  /** The registered route. */
  route: Route;
  /** The route's callbacks, in registration order: any functions, as `Route.callbacks` types them. */
  callbacks: ((...args: never[]) => void)[];
}

/**
 * Thrown inside {@link BunRouter.matchRoute} when a captured path or host value
 * is not valid percent-encoding. Caught by the matcher and turned into an
 * error pipeline entry; never escapes the router.
 */
class ParamDecodeFailure {
  constructor(
    /** The raw, undecodable value. */
    readonly value: string,
  ) {}
}

/**
 * `decodeURIComponent` for a captured param, as Express 5's router does it: an
 * empty value is returned as-is, and a malformed escape raises
 * {@link ParamDecodeFailure} rather than a bare `URIError`.
 */
function decodeParam(value: string): string {
  // `decodeURIComponent` changes nothing but `%` escapes, and only a `%` can
  // make it throw: without one the value is already decoded.
  if (!value.includes("%")) {
    return value;
  }

  try {
    return decodeURIComponent(value);
  } catch (error) {
    if (error instanceof URIError) {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- an internal signal, not an Error (no stack captured): the matcher's caller catches it by class and it never leaves the router
      throw new ParamDecodeFailure(value);
    }
    throw error;
  }
}

/**
 * The error Express 5 passes to `next()` for a param it cannot decode: a
 * `URIError` whose message names the raw value, with `status: 400`. A fresh
 * instance per request, since error handlers may mutate what they receive.
 */
function createParamDecodeError(value: string): URIError & { status: number } {
  return Object.assign(new URIError(`Failed to decode param '${value}'`), {
    status: 400,
  });
}

/**
 * Whether a `host` option is a literal hostname (optionally with a port), as
 * opposed to a pattern like `:tenant.example.com` or `*.example.com`. Only a
 * literal can serve as the origin {@link BunRouter.fetch} resolves paths against.
 */
const LITERAL_HOST_RE = /^[\w-]+(?:\.[\w-]+)*(?::\d+)?$/;

/**
 * A single executable unit in the request pipeline — one callback of one
 * matched route. Cached per request signature (see {@link BunRouter.getCacheKey}).
 */
export interface MatchedLayerRecord {
  /** Index of the owning route within `routes()`. */
  routeIndex: number;
  /** Index of the callback within the route's `callbacks`. */
  callbackIndex: number;
  /** True when the callback's arity is 4 — an Express-style error handler. */
  isErrorHandler: boolean;
  /** True when the owning route declares an HTTP method (a route handler). */
  isRouteHandler: boolean;
  /**
   * Id of the mounted sub-router this layer belongs to — `0` for the router's
   * own routes, a positive id for each `use(subRouter)` mount. `next('router')`
   * exits a mount by skipping every layer that shares its id.
   */
  routerId: number;
  /** The route match result (params/subdomains) for this request. */
  matched: matchedRoute;
  /**
   * `req.baseUrl` while this layer runs: the part of the request path its
   * mount (a `use(path, …)` prefix or a mounted router's path) matched, without
   * a trailing slash. `""` for a layer outside any mount.
   */
  baseUrl: string;
}

/**
 * A {@link MatchedLayerRecord} resolved against the live callback reference:
 * an error handler (four parameters) or a route handler or middleware.
 */
export type MatchedLayer = MatchedLayerRecord &
  (
    | {
        /** An error handler: called with the error first. */
        isErrorHandler: true;
        /** The callback. */
        callback: RouterErrorMiddlewareHandler;
      }
    | {
        /** A route handler or middleware. */
        isErrorHandler: false;
        /** The callback. */
        callback: RouterHandler;
      }
  );

export interface RouteConstructorOption {
  path?: string | null;
  callbacks: ((...args: never[]) => void)[];
  name?: string | null;
  group?: string | null;
  host?: string | null;
  method?: string | string[] | null;
  caseSensitive?: boolean | null;
}

/**
 * Where the module defining {@link RouteClass} is on disk: this package's
 * `lib/utils/route.ts`, or a path inside the executable's own file system in
 * one built with `bun build --compile`.
 *
 * @deprecated Nothing reads it: {@link RouteClass} is exported directly.
 * Kept for code that read it; it will be removed in a major release.
 */
export const routeModulePath: string = new URL(
  "./utils/route.ts",
  import.meta.url,
).pathname;

/** The constructor of {@link RouteClass}. */
type RouteConstructor = new (options: RouteConstructorOption) => Route;

/**
 * The class of the routes a `BunRouter` lists (`routes()`): `new
 * RouteClass({ path, callbacks })` builds a route as routejs did, with
 * `match()`, `setName()` and the same fields.
 */
export const RouteClass: RouteConstructor = Route;

/**
 * The path routejs is given for a route whose regex is compiled here
 * ({@link compileRoutePath}'s Express mode): routejs throws on syntax it does
 * not know (a quoted name), so it compiles this and the regex is replaced.
 */
const EXPRESS_MODE_PLACEHOLDER = "/";

/** The subdomains of every cached match that captured none, shared and frozen. */
const NO_SUBDOMAINS: Readonly<Record<string, string>> = Object.freeze({});

/**
 * Whether a `use()` prefix gets its own plan. `"/"` and `""` stay routejs's,
 * which matches every path, as Express's `use("/")` does (its router's
 * `slash` shortcut; path-to-regexp itself would match `/` alone).
 */
function hasGroupPlan(group: string | null | undefined): group is string {
  return group != null && group !== "" && group !== "/";
}

/**
 * Joins a mount path and a sub-router's path, as Express matches a mounted
 * router (against what the mount leaves): a path starting with `{` is
 * appended as it is (`/api` + `{/*rest}` is `/api{/*rest}`, where
 * `path.join` would insert a `/` and make the group's slash mandatory).
 */
function joinMountPath(mount: string, sub: string): string {
  if (sub.startsWith("{")) {
    return mount.replace(/\/+$/, "") + sub;
  }
  return join(mount, sub);
}

/**
 * The path routejs compiles for a route path or group: as written when there
 * is no plan or it is routejs's (named wildcards bridged), a placeholder when
 * the regex is compiled here.
 */
function routejsSource(
  source: string | null | undefined,
  plan: RoutePathPlan | undefined,
): string | null | undefined {
  if (plan === undefined) {
    return source;
  }
  return plan.mode === "routejs" ? plan.path : EXPRESS_MODE_PLACEHOLDER;
}

/**
 * The {@link PathSyntaxError} to throw in place of routejs's rejection of a
 * routejs-mode `source` (routejs throws `"<path> invalid regular
 * expression"`), or `undefined` when `error` is about something else.
 */
function readRejectedPath(
  error: unknown,
  source: string | null | undefined,
  plan: RoutePathPlan | undefined,
): PathSyntaxError | undefined {
  if (
    plan?.mode === "routejs" &&
    error instanceof TypeError &&
    error.message === `${source} invalid regular expression`
  ) {
    return plan.error;
  }
  return undefined;
}

/**
 * routejs's prefix regex for a route handler's mount `group`, with the case
 * setting applied; routejs's rejection of a routejs-mode group surfaces as
 * the plan's {@link PathSyntaxError}, as the route's own path does.
 */
function routejsPrefix(
  group: string | null | undefined,
  plan: RoutePathPlan | undefined,
  caseSensitive: boolean,
): RegExp {
  let regexp: RegExp;
  try {
    regexp = new RouteClass({ group, callbacks: [], caseSensitive }).pathRegexp;
  } catch (error) {
    throw readRejectedPath(error, group, plan) ?? error;
  }
  return withCaseSensitivity(regexp, caseSensitive);
}

/**
 * Installs what a plan decided on a freshly built routejs `Route`: for an
 * Express-mode path, its regex, capture keys and kinds, and path-to-regexp's
 * path builder; for a routejs path with named wildcards, the published keys
 * and kinds, and a builder that takes them. Nothing for a plain routejs path.
 */
function applyPlan(
  route: RouteWithGroup,
  plan: RoutePathPlan | undefined,
): void {
  if (plan === undefined) {
    return;
  }
  if (plan.mode === "express") {
    route.pathRegexp = plan.compiled.regexp;
    route.params = plan.compiled.names;
    route.paramKinds = plan.compiled.kinds;
    route.compilePathRegexpToPath = plan.toPath;
    return;
  }
  if (plan.remap === undefined) {
    return;
  }
  const routejsKeys = route.params;
  const { names, kinds } = plan.remap(routejsKeys);
  route.params = names;
  route.paramKinds = kinds;
  const routejsBuild = route.compilePathRegexpToPath;
  if (routejsBuild !== undefined) {
    // routejs's builder knows its own numbered keys; translate the
    // published ones (a wildcard's array joined, raw, as routejs builds).
    // The values are copied as their descriptors: a param may be any value,
    // which routejs's builder reads as it reads its own.
    route.compilePathRegexpToPath = (params = {}) => {
      const given = Object.getOwnPropertyDescriptors(params);
      const mapped: PropertyDescriptorMap = {};
      for (const key of Object.keys(given)) {
        const descriptor = given[key];
        if (descriptor.enumerable === true && !isNumeric(key)) {
          mapped[key] = descriptor;
        }
      }
      for (let i = 0; i < routejsKeys.length; i++) {
        const key = routejsKeys[i];
        if (typeof key !== "number") {
          continue;
        }
        const descriptor: PropertyDescriptor | undefined = given[names[i]];
        if (descriptor !== undefined && descriptor.value !== undefined) {
          mapped[key] = Array.isArray(descriptor.value)
            ? { value: descriptor.value.join("/"), enumerable: true }
            : descriptor;
        }
      }
      return routejsBuild(Object.defineProperties({}, mapped));
    };
  }
}

/**
 * `value` split on `/`, each segment decoded: a wildcard's `string[]`,
 * **frozen** when `shared`. A cached match's params are shared with later
 * requests; each request gets its own writable copy ({@link copyParams}), and
 * the cached array stays frozen so nothing can change it for the next
 * request. A match made for one request alone (the cache off) is its own and
 * stays writable. Built on a cache miss only, so a hit pays nothing. Typed
 * `string[]`, as Express types it.
 */
function decodeWildcard(value: string, shared: boolean): string[] {
  const segments = value.split("/");
  for (let i = 0; i < segments.length; i++) {
    segments[i] = decodeParam(segments[i]);
  }
  if (shared) {
    Object.freeze(segments);
  }
  return segments;
}

/**
 * Default cap on the matched-pipeline cache (`routeCacheMax`).
 *
 * The cache is keyed by *resolved path*, so a route carrying an id consumes one
 * entry per distinct id seen — its size tracks traffic, not the route table.
 * Sized below the live path set, every request both misses and pays eviction,
 * which is strictly worse than no cache at all; the cap is therefore set high
 * enough to cover realistic id cardinality. Entries are small (an array of
 * layer descriptors referencing existing callbacks), so the memory ceiling is
 * modest. Override per adapter, or pass `0` to disable the cache.
 */
export const DEFAULT_ROUTE_CACHE_MAX = 50_000;

/**
 * The most memory the matched-pipeline cache holds, as
 * {@link routeCacheEntryBytes} estimates it, whatever `routeCacheMax` allows:
 * its key is the request's path, so the client decides how many entries it
 * makes and how long each one is. Without it, 50,000 entries of fresh 8-digit
 * ids held 29 MB of heap and 107 MB of resident memory, and paths near Bun's
 * 16 KB request-line limit about 800 MB (measured on Bun 1.5.0). With it,
 * about 10,000 short paths fit, which a working set that pays for the cache
 * rarely exceeds; the oldest is evicted to make room.
 */
const ROUTE_CACHE_MAX_BYTES = 8 * 1024 * 1024;

/**
 * Paths longer than this are matched afresh on every request and never
 * cached: a long path is rare, and the one a client invents to fill the
 * cache.
 */
const ROUTE_CACHE_MAX_PATH_LENGTH = 1024;

/**
 * Bytes per cache entry that do not grow with the path: the entry record, the
 * layers array and a layer, the match and its params, the map slot (measured
 * about 730 for one route's pipeline on Bun 1.5.0).
 */
const ROUTE_CACHE_ENTRY_BYTES = 768;

/**
 * A cache entry's estimated size: {@link ROUTE_CACHE_ENTRY_BYTES} plus its
 * key, which the entry holds once (a param's value shares the path's string).
 */
function routeCacheEntryBytes(key: string): number {
  return ROUTE_CACHE_ENTRY_BYTES + key.length;
}

/**
 * The `returns()` tables among a route's `callbacks` when a validator among
 * them declares `responses` too, so the validator checks them with its own;
 * `undefined` when the route has no such pair. A status both declare throws
 * a `ConfigError`: a route takes one table.
 */
function returnsTables(
  route: Route,
  callbacks: readonly RouteCallback[],
): OutboundDef[] | undefined {
  const tables: OutboundDef[] = [];
  const validators: OutboundDef[] = [];
  for (const callback of callbacks) {
    const table = returnsTableOf(callback);
    if (table !== undefined) {
      tables.push(table);
      continue;
    }
    const declared = responseBindingOf(callback)?.responses;
    if (declared !== undefined) validators.push(declared);
  }
  if (tables.length === 0 || validators.length === 0) return undefined;
  for (const table of tables) {
    for (const declared of validators) {
      const both = Object.keys(table).filter((status) => status in declared);
      if (both.length > 0) {
        const method =
          typeof route.method === "string" && route.method !== ""
            ? route.method.toUpperCase()
            : "ALL";
        throw new ConfigError(
          `${method} ${route.path}: returns() and validate() both declare responses for ${both.join(", ")}; a route takes one table, so declare each status in one of them.`,
        );
      }
    }
  }
  return tables;
}

/**
 * What a verb's implementation takes: any function. Its overloads decide
 * what a caller may pass; this only has to accept every one of them, the
 * typed handlers included, which `RouterCallback` does not.
 */
type AnyRouteFunction = (...args: never[]) => void;

/** A route of this router: every field `BunRouter` records is on `Route`. */
type RouteWithGroup = Route;

/** The modes `responseValidation` takes. */
const RESPONSE_VALIDATION_MODES: readonly ResponseValidationMode[] = [
  "off",
  "warn",
  "error",
];

/** Tags the middleware {@link acceptUndecodableBody} returns. */
const UNDECODABLE_BODY_MARK: unique symbol = Symbol.for(
  "@bunnery/common.acceptUndecodableBody",
);

/** A pass-through middleware tagged by {@link acceptUndecodableBody}. */
type UndecodableBodyMarker = RouterHandler & {
  [UNDECODABLE_BODY_MARK]?: true;
};

/** A route's callback, read for an {@link acceptUndecodableBody} marker. */
type MarkableCallback = RouteCallback & {
  readonly [UNDECODABLE_BODY_MARK]?: true;
};

/**
 * Opts one route in to receiving a request whose body could not be decoded,
 * which a `BunHttpAdapter` (or @bunnery/nest's adapter) otherwise refuses before
 * routing. It goes among the route's callbacks:
 *
 * ```ts
 * router.post("/hooks", acceptUndecodableBody(), (req, res) => {
 *   if (req.bodyDecodingError) return res.status(400).json({ code: "BAD_BODY" });
 *   // …
 * });
 * ```
 *
 * The request is then routed as `router.fetch()` routes every request:
 * `req.body` unset, the refusal on `req.bodyDecodingError` (`415` for a
 * `Content-Encoding` that cannot be decoded, `400` for a corrupt stream or a
 * JSON body that does not parse). It is the per-route form of the router
 * option `acceptUndecodableBody: true`, and wins over a router's `false`. A
 * body over its cap is still refused with `413`. See
 * {@link BunRouter.routesUndecodableBody} for which route decides.
 *
 * The middleware itself only calls `next()`.
 */
export function acceptUndecodableBody(): RouterHandler {
  const marker: UndecodableBodyMarker = (_req, _res, next) => next();
  marker[UNDECODABLE_BODY_MARK] = true;
  return marker;
}

/** Whether a route's `callbacks` carry an {@link acceptUndecodableBody} marker. */
function hasUndecodableBodyMarker(
  callbacks: readonly MarkableCallback[],
): boolean {
  for (const callback of callbacks) {
    if (
      typeof callback === "function" &&
      callback[UNDECODABLE_BODY_MARK] === true
    ) {
      return true;
    }
  }
  return false;
}

/**
 * `regexp` with its case-insensitive flag matching `caseSensitive`: `i` added
 * when matching ignores case, left as it is otherwise. Returns the same
 * instance when nothing needs to change.
 */
function withCaseSensitivity(regexp: RegExp, caseSensitive: boolean): RegExp {
  if (caseSensitive || regexp.flags.includes("i")) {
    return regexp;
  }
  return new RegExp(regexp.source, `${regexp.flags}i`);
}

/** The part of `requestPath` a route's mount matched, as `req.baseUrl`. */
function matchBaseUrl(route: RouteWithGroup, requestPath: string): string {
  const regexp = route.baseUrlRegexp;
  if (!regexp) {
    return "";
  }
  const matched = regexp.exec(requestPath)?.[0] ?? "";
  // Express strips one trailing slash (its router's `removed`): a router
  // mounted at `/` has baseUrl "", and `/a/*rest` matching `/a/b//` has
  // `/a/b/`.
  return matched.endsWith("/") ? matched.slice(0, -1) : matched;
}

/**
 * The matched pipelines holding a `throttle()` or `skipThrottle()`, which
 * read the request's pipeline (`recordThrottlePipeline`); a request through
 * any other pipeline skips the recording.
 */
const THROTTLED_PIPELINES = new WeakSet<readonly MatchedLayer[]>();

/** Appends `entry`'s route's callbacks to `layers`, one fully-resolved layer each. */
function appendLayers(layers: MatchedLayer[], entry: MatchedEntry): void {
  const failedValue = entry.decodeFailure;
  if (failedValue !== undefined) {
    // One layer standing in for the whole route, raising a fresh error per
    // request (the array may be cached and shared).
    const raiseDecodeError: RouterHandler = (_req, _res, next) =>
      next(createParamDecodeError(failedValue));
    layers.push({
      routeIndex: entry.routeIndex,
      callbackIndex: 0,
      isErrorHandler: false,
      isRouteHandler: false,
      routerId: entry.routerId,
      matched: entry.matched,
      baseUrl: entry.baseUrl,
      callback: raiseDecodeError,
    });
    return;
  }
  const callbacks = entry.route.callbacks;
  for (
    let callbackIndex = 0;
    callbackIndex < callbacks.length;
    callbackIndex++
  ) {
    const callback = callbacks[callbackIndex];
    if (typeof callback !== "function") {
      continue;
    }
    // Express identifies error handlers purely by arity (4 params).
    if (isErrorCallback(callback)) {
      layers.push({
        routeIndex: entry.routeIndex,
        callbackIndex,
        isErrorHandler: true,
        isRouteHandler: entry.isRouteHandler,
        routerId: entry.routerId,
        matched: entry.matched,
        baseUrl: entry.baseUrl,
        callback,
      });
    } else if (isHandlerCallback(callback)) {
      layers.push({
        routeIndex: entry.routeIndex,
        callbackIndex,
        isErrorHandler: false,
        isRouteHandler: entry.isRouteHandler,
        routerId: entry.routerId,
        matched: entry.matched,
        baseUrl: entry.baseUrl,
        callback,
      });
    }
  }
}

/** The bit every non-standard method shares (see {@link methodBit}). */
const OTHER_METHOD = 1 << 30;

/**
 * A method's bit in {@link RouteFacts.methods}: the standard methods have one
 * each; any other shares {@link OTHER_METHOD}, and is compared as a string.
 */
function methodBit(method: string): number {
  switch (method) {
    case "GET":
      return 1;
    case "HEAD":
      return 2;
    case "POST":
      return 4;
    case "PUT":
      return 8;
    case "DELETE":
      return 16;
    case "PATCH":
      return 32;
    case "OPTIONS":
      return 64;
    default:
      return OTHER_METHOD;
  }
}

/** {@link RouteFacts.methods} of a route without a method: it takes every request. */
const ANY_METHOD = -1;

/**
 * The bits of the routes a request with `method` (upper case) may reach: its
 * own, and for `HEAD`, `GET`'s, since a route without a `HEAD` handler of
 * its own answers it with its `GET` one.
 */
function requestMethodBits(method: string): number {
  const bit = methodBit(method);
  return bit === 2 ? 3 : bit;
}

/** What the router works out about a route when its table is indexed. */
interface RouteFacts {
  /**
   * The route's methods as {@link methodBit} bits, or {@link ANY_METHOD}. A
   * request reaches it only when its {@link requestMethodBits} share one.
   */
  methods: number;
  /**
   * The route's layers, when every request it matches gets the same ones:
   * it captures nothing, has no host pattern and no mount whose matched text
   * would be its `baseUrl`. `undefined` for any other route, which is
   * matched per request.
   */
  layers: MatchedLayer[] | undefined;
}

/** {@link RouteFacts} of `route`, the `routeIndex`th of its table. */
function routeFacts(route: RouteWithGroup, routeIndex: number): RouteFacts {
  let methods = ANY_METHOD;
  const declared = route.method;
  if (declared) {
    methods = 0;
    if (isArray(declared)) {
      for (const each of declared) {
        methods |= methodBit(each);
      }
    } else {
      methods = methodBit(declared);
    }
  }
  let layers: MatchedLayer[] | undefined;
  const params: readonly (string | number)[] | undefined = route.params;
  if (
    route.pathRegexp &&
    !route.hostRegexp &&
    !route.baseUrlRegexp &&
    (params === undefined || params.length === 0)
  ) {
    layers = [];
    appendLayers(layers, {
      routeIndex,
      route,
      matched: {
        host: route.host,
        method: route.method,
        path: route.path,
        callbacks: route.callbacks,
        params: NO_PARAMS,
        subdomains: NO_SUBDOMAINS,
      },
      decodeFailure: undefined,
      baseUrl: "",
      isRouteHandler: route.isEndpoint === true,
      routerId: route.routerGroupId ?? 0,
    });
  }
  return { methods, layers };
}

/**
 * Whether a route being flattened in from another router is a route handler.
 *
 * A BunRouter route carries the answer in `isEndpoint`. A route from a plain
 * `@routejs/router` `Router` does not, so it is inferred the way that router
 * builds them: verb/`all`/`any`/`add` routes have a `path`, while `use`
 * middleware has only a `group` prefix.
 */
function isEndpointRoute(route: RouteRecord): boolean {
  return route.isEndpoint ?? (route.path !== null && route.path !== undefined);
}

/**
 * A route read from another router as it is taken in (`use(router)`,
 * `group()`, `domain()`): the fields a `BunRouter`'s routes have, which a
 * plain `@routejs/router` router's routes have too.
 */
interface RouteRecord {
  /** The host pattern, if any. */
  host?: string | null;
  /** The method(s), or none for any. */
  method?: string | string[] | null;
  /** The exact path; none for middleware. */
  path?: string | null;
  /** The prefix (middleware) or the mount it came through. */
  group?: string | null;
  /** The route's name. */
  name?: string | null;
  /** The route's callbacks: any functions, as `Route.callbacks` types them. */
  callbacks: ((...args: never[]) => void)[];
  /** Whether a `BunRouter` registered it as a route handler; absent on a plain `@routejs/router` route. */
  isEndpoint?: boolean;
  /** What a `BunRouter` decided about an undecodable body (see `Route`). */
  acceptUndecodableBody?: boolean;
  /** How many flattens deep the route is (see `Route`). */
  mountDepth?: number;
  /** The innermost router's `responseValidation` (see `Route`). */
  responseValidation?: ResponseValidationMode;
  /** The innermost router's `responseOutput` (see `Route`). */
  responseOutput?: ResponseOutputMode;
  /** The routers' `commonResponses`, innermost last (see `Route`). */
  commonResponses?: readonly OutboundDef[];
  /** The logger of the router whose settings win (see `Route`). */
  responseLogger?: () => Logger;
}

/** A router another can take in: anything that lists its routes. */
interface RouteSource {
  /** The routes, in registration order. */
  routes: () => readonly RouteRecord[];
}

/**
 * Whether `value` is a router to take in rather than a callback: a
 * `BunRouter`, or any object listing its routes as `@routejs/router`'s
 * `Router` does.
 */
function isRouteSource(value: unknown): value is RouteSource {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    "routes" in value &&
    typeof value.routes === "function"
  );
}

/** Whether `value` is a route (a `BunRouter`'s, or a `@routejs/router` one). */
function isRouteRecord(value: unknown): value is RouteRecord {
  return (
    value instanceof Route ||
    (typeof value === "object" &&
      value !== null &&
      !Array.isArray(value) &&
      "callbacks" in value &&
      Array.isArray(value.callbacks) &&
      "pathRegexp" in value &&
      value.pathRegexp instanceof RegExp)
  );
}

/**
 * What {@link BunRouter.handler}'s function reads a request's host, method
 * and URL from: Node-style fields, or uWebSockets.js's getters.
 */
interface HandlerRequest {
  /** The request's headers; `host` is read. */
  headers?: { host?: string | null } | null;
  /** The request method. */
  method?: string;
  /** The request target. */
  url?: string;
  /** uWebSockets.js's header getter. */
  getHeader?: (name: string) => string;
  /** uWebSockets.js's method getter. */
  getMethod?: () => string;
  /** uWebSockets.js's URL getter. */
  getUrl?: () => string;
}

/**
 * A router the untyped `use` overloads accept: a plain `@routejs/router`
 * `Router`, or a `BunRouter` that declared no mount context.
 *
 * A router that *did* declare one must go through the typed `use` overloads,
 * which check the declaration against the path it is actually mounted at.
 * Without this the wide overload would swallow a mismatch silently.
 */
export type UnmountedRouter = RouteSource & {
  readonly __mount?: { path: ""; shape: EmptyShape };
};

/**
 * What {@link BunRouter.fetch} accepts.
 *
 * - a `Request` — used as-is
 * - a `string` or `URL` — a `GET` to that path or URL
 * - a `RequestInit` carrying a `url` — any method, headers and body
 *
 * Whichever form, a URL's `#fragment` is dropped, as an HTTP client drops it:
 * a served request never carries one, so `"/p/a#1/v"` is `/p/a` here too.
 */
/**
 * The callback form of `group()`/`domain()`, as the implementation receives it.
 * Its parameter is `never` so that every overload's callback, whatever mount
 * its router declares, fits; the overloads above it carry the real types.
 */
type GroupCallback = (router: never) => void;

/**
 * The callback form as it is run: given a fresh `BunRouter`, whose declared
 * mount is a compile-time view (at run time every router is the same class).
 */
type GroupCallbackForm = (router: BunRouter) => void;

/** What `group()`, `domain()` and a mount take in: callbacks, routers and routes, or lists of them. */
type MergeItem = RouteCallback | RouteSource | RouteRecord | MergeItem[];

/**
 * Whether `value` is the callback form of `group()`/`domain()`: the only
 * argument, a function of at most one parameter, which is given the router.
 */
function isGroupCallback(
  value: RouterCallback | UnmountedRouter | GroupCallback | undefined,
): value is GroupCallbackForm {
  return typeof value === "function" && value.length <= 1;
}

/** Whether every item of `list` is a callback, as a route's callbacks must be. */
function isCallbackList(list: MergeItem[]): list is RouteCallback[] {
  return list.every((item) => typeof item === "function");
}

export type FetchInput =
  string | URL | Request | (FetchInit & { url: string | URL });

/**
 * The `RequestInit` a socket-free `fetch()` takes ({@link BunRouter.fetch} and
 * both adapters'), with what a socket would otherwise supply.
 */
export interface FetchInit extends RequestInit {
  /**
   * The socket peer's IP address the request reports, as a served request's
   * `server.requestIP()` would: `req.ip` (before `trustProxy`),
   * `req.socket.remoteAddress` and what `trustProxy` judges the proxy by, so
   * a test can put a request behind any proxy or client address, e.g.
   * `"203.0.113.5"` or `"::1"`. Its family follows its form and its port is
   * `0`. Unset, the request has no peer (`req.ip` is `""`), as before. Read
   * from `init` even when the input is a `Request`, and from the init form;
   * `init`'s wins. Anything but an IPv4 or IPv6 address throws a `TypeError`.
   */
  remoteAddress?: string;
  /**
   * The client certificate this in-process caller verified, as an
   * `X509Certificate` (from `node:crypto`) or its DER bytes:
   * `clientCertificate(req)` from `@bunnery/common/mtls` reports it, with
   * `source: "front"`. `serveMtls()` passes the certificate its `node:https`
   * handshake verified. Anything that calls `fetch()` in the process can set
   * it, so it is a claim of the caller, as `remoteAddress` is; a request
   * from a socket never carries it. Read from `init` even when the input is
   * a `Request`, and from the init form; `init`'s wins. Anything but an
   * `X509Certificate` or a `Uint8Array` throws a `TypeError`.
   */
  clientCertificate?: X509Certificate | Uint8Array;
}

/** Origin used when {@link BunRouter.fetch} is given a bare path. */
const FETCH_DEFAULT_ORIGIN = "http://localhost";

/**
 * A stand-in for the `Bun.serve` server that {@link BunRouter.fetch} passes to
 * `BunRequest`. There is no socket, so there is no peer address (unless the
 * caller names one, {@link FetchInit.remoteAddress}, which
 * `SocketFreeExchange.serverFor` layers over this), and an upgrade cannot
 * succeed — reporting that honestly is better than pretending.
 * Nor is there an idle timeout, so exempting a request from it
 * (`req.socket.setTimeout(0)`) is a no-op that succeeds, as it does served.
 */
const fetchStubServer: Pick<BunServer, "requestIP" | "upgrade" | "timeout"> = {
  requestIP: () => null,
  upgrade: () => false,
  timeout: () => {},
};

// eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the socket-free stand-in server: fetch() has no socket, so it answers requestIP, upgrade and timeout as a socket-free request can, and nothing else
export const FETCH_STUB_SERVER = fetchStubServer as Parameters<
  typeof BunRequestClass.init
>[1];

/**
 * Whether `input` is a `Request`, recognised by shape rather than by
 * `instanceof`.
 *
 * `instanceof Request` compares against whatever `globalThis.Request` is at
 * call time. A DOM shim (happy-dom's `GlobalRegistrator`, jsdom) replaces it,
 * after which a native Bun `Request` fails the check and would be taken for a
 * bodiless `GET`. Capturing the native constructor at module load does not
 * fix that either: a shim registered in a test preload is installed before
 * this module loads. A `RequestInit` never has `arrayBuffer`, and a `URL` has
 * neither `method` nor `arrayBuffer`, so the forms cannot be confused.
 */
function isRequestLike(input: unknown): input is Request {
  if (typeof input !== "object" || input === null) {
    return false;
  }
  return (
    "url" in input &&
    typeof input.url === "string" &&
    "method" in input &&
    typeof input.method === "string" &&
    "arrayBuffer" in input &&
    typeof input.arrayBuffer === "function"
  );
}

/** Builds a native `Request` from anything {@link FetchInput} allows. */
export function toNativeRequest(
  input: FetchInput,
  init?: RequestInit,
  origin: string = FETCH_DEFAULT_ORIGIN,
): Request {
  if (isRequestLike(input)) {
    // Already a request: `init` would have to rebuild it (and re-read its
    // body), so it is ignored rather than silently half-applied. Rebuilt only
    // to drop a fragment, carrying its method, headers, body and signal over.
    const url = withoutFragment(input.url);
    if (url === input.url) {
      return input;
    }
    // Only a `Request` of the current global's own class can be rebuilt: the
    // constructor used is that same class, so it accepts its own signal and
    // body. A foreign one — happy-dom's in a DOM test, or a native one once a
    // shim replaced the global — passes through as before, fragment and all:
    // this function is synchronous, so it cannot re-read a foreign body into a
    // new request. The router still matches on its path alone.
    if (!(input instanceof Request)) {
      return input;
    }
    // A used request is not rebuilt either. The Fetch spec throws on
    // rebuilding one; Bun instead gives it an empty body (oven-sh/bun#44307),
    // which would hand the route a body that looks unread. As-is, it behaves
    // exactly as a used request without a fragment: `BunRequest` reads a used
    // body as no body, and the router matches on the path before the `#`.
    if (input.bodyUsed) {
      return input;
    }
    return new Request(url, input);
  }

  // The init form is the only object form carrying a `url`; any other
  // non-string is a `URL`. Told apart by shape for the same reason as above:
  // a shim may replace `globalThis.URL` too.
  const initForm =
    typeof input === "object" && "url" in input && input.url !== undefined
      ? input
      : undefined;
  const target = initForm ? initForm.url : input;
  let options: RequestInit | undefined = initForm
    ? { ...initForm, ...init }
    : init;
  const body = options?.body;

  // `Request` accepts a string or another `Request`, not a `URL`. A bare path
  // is appended to the origin rather than resolved against it: resolved,
  // `//x` would be a protocol-relative URL naming the host `x` (or, for `//`,
  // no host at all), while on the wire it is a path, as Bun serves it.
  const text = String(target);
  const url = withoutFragment(
    (typeof target === "string" && text.startsWith("/")
      ? new URL(new URL(origin).origin + text)
      : new URL(text, origin)
    ).href,
  );
  // No body and no method: a `GET`, which a client frames with nothing.
  if ((body === undefined || body === null) && options?.method === undefined) {
    return new Request(url, options);
  }
  // A `FormData` is serialised once, here, into the `Blob` the request then
  // carries, so its length is known: the same bytes and boundary Bun's own
  // serialisation gives it, and the same implied `Content-Type`.
  let sent: RequestInit["body"] = body;
  if (typeof FormData === "function" && body instanceof FormData) {
    const blob = peekBodyBlob(body);
    if (blob !== undefined) {
      options = { ...options, body: blob };
      sent = blob;
    }
  }
  const request = new Request(url, options);
  frameInProcessBody(request, sent);
  return request;
}

/**
 * Gives a request built in process the framing header a client puts on the
 * wire, which `new Request()` never adds: `Content-Length` for a body whose
 * size is known, `Transfer-Encoding: chunked` for a stream, and
 * `Content-Length: 0` for no body on any method but `GET` and `HEAD`. A
 * served request always has one of them (HTTP/1.1 frames every body), and
 * `type-is` — `req.is()`, body-parser's "has a body" — reads them, so
 * without them a socket-free request with a body read as one without.
 *
 * What Bun's `fetch` client sends, per body kind (measured, Bun 1.4.4):
 * a string, bytes, a `Blob`/`File`, `URLSearchParams` and `FormData` get
 * their byte length; a `ReadableStream` or async iterable is chunked; no
 * body is `Content-Length: 0`, except on `GET`/`HEAD`. Two differ, as they
 * cannot be told apart without reading the stream: Bun's client sends a
 * `Content-Length` for a stream it can see is a `Blob`'s (`response.body`)
 * or is already closed and empty, where this says chunked.
 *
 * A header the caller set (either of the two) is left alone, as is
 * everything else about the request.
 */
function frameInProcessBody(request: Request, body: RequestInit["body"]): void {
  if (body === undefined || body === null) {
    const method = request.method;
    if (method === "GET" || method === "HEAD") {
      return;
    }
  }
  const headers = request.headers;
  if (headers.has("content-length") || headers.has("transfer-encoding")) {
    return;
  }
  const length =
    body === undefined || body === null ? 0 : knownBodyLength(body);
  if (length === undefined) {
    headers.set("Transfer-Encoding", "chunked");
  } else {
    headers.set("Content-Length", String(length));
  }
}

/**
 * The byte length a request body of this kind is sent with, or `undefined`
 * for one sent chunked (a stream, an async iterable). Read without
 * serialising anything but `URLSearchParams` (ASCII once encoded) and,
 * for a kind not named here, Bun's own conversion of it.
 */
function knownBodyLength(body: Bun.BodyInit): number | undefined {
  if (typeof body === "string") {
    return Buffer.byteLength(body, "utf8");
  }
  if (
    body instanceof ArrayBuffer ||
    ArrayBuffer.isView(body) ||
    (typeof SharedArrayBuffer === "function" &&
      body instanceof SharedArrayBuffer)
  ) {
    return body.byteLength;
  }
  if (body instanceof Blob) {
    // A `Bun.file()` of a stream (`/dev/stdin`, a pipe) has size `Infinity`.
    return Number.isFinite(body.size) ? body.size : undefined;
  }
  if (body instanceof URLSearchParams) {
    return body.toString().length;
  }
  if (
    body instanceof ReadableStream ||
    (typeof body === "object" &&
      Symbol.asyncIterator in body &&
      typeof body[Symbol.asyncIterator] === "function")
  ) {
    return undefined;
  }
  // Anything else (a number, an object, a `FormData` a shim made): measured
  // the way Bun converts it, through the same body extraction.
  return peekBodyBlob(body)?.size;
}

/**
 * `body` as the `Blob` Bun's body extraction makes of it, when that is
 * ready synchronously (it is for every kind but a stream); `undefined`
 * otherwise, the conversion's outcome ignored.
 */
function peekBodyBlob(body: Bun.BodyInit): Blob | undefined {
  let pending: Promise<Blob>;
  try {
    pending = new Response(body).blob();
  } catch {
    return undefined;
  }
  if (Bun.peek.status(pending) === "fulfilled") {
    const blob = Bun.peek(pending);
    return blob instanceof Blob ? blob : undefined;
  }
  pending.catch(ignoreLate);
  return undefined;
}

/**
 * Opens the {@link SocketFreeExchange} a socket-free `fetch()` serves
 * through, over the native request {@link toNativeRequest} builds from
 * `input`: the caller's own `Request`, not rebuilt, or one built from a path
 * or `RequestInit`. The handler's `req.signal` is the exchange's, so the
 * caller leaving (a cancelled streamed body, an abort of the caller's own
 * signal) aborts it as a served disconnect does; `req.request.signal` stays
 * the caller's.
 *
 * Serve the exchange's `request`, racing each step that waits with
 * {@link SocketFreeExchange.race} and handing the caller
 * {@link SocketFreeExchange.deliver}'s response; reject first with
 * {@link SocketFreeExchange.preflight} when it says to.
 *
 * Exported only so @bunnery/nest's adapter serves `fetch()` through the same
 * path; not part of the supported API, and it may change without notice.
 *
 * @internal
 */
export function openSocketFree(
  input: FetchInput,
  init?: FetchInit,
  origin: string = FETCH_DEFAULT_ORIGIN,
): SocketFreeExchange {
  const peer = fetchPeer(input, init);
  const certificate =
    init?.clientCertificate ??
    (typeof input === "object" && !isRequestLike(input) && "url" in input
      ? input.clientCertificate
      : undefined);
  if (
    certificate !== undefined &&
    !(
      certificate instanceof Uint8Array ||
      (typeof certificate === "object" &&
        certificate !== null &&
        "raw" in certificate &&
        certificate.raw instanceof Uint8Array)
    )
  ) {
    throw new TypeError(
      "fetch(): clientCertificate must be an X509Certificate or its DER bytes (a Uint8Array)",
    );
  }
  if (isRequestLike(input)) {
    // The current global's own `Request` is copied, once, before any handler
    // runs; a foreign one (happy-dom's, or a native one once a shim replaced
    // the global) cannot be, and is served as passed.
    const exchange =
      input instanceof Request
        ? new SocketFreeExchange(
            copyCallerRequest(input),
            undefined,
            true,
            peer,
            input,
          )
        : new SocketFreeExchange(input, undefined, true, peer);
    if (certificate !== undefined) exchange.clientCertificate = certificate;
    return exchange;
  }
  const request = toNativeRequest(input, init, origin);
  // The signal the request was built with, read from its `RequestInit`
  // rather than from the request, whose signal Bun creates on first read:
  // `init`'s wins over the init form's, as in `toNativeRequest`'s spread.
  const caller =
    init !== undefined && "signal" in init
      ? init.signal
      : typeof input === "object" && "url" in input && "signal" in input
        ? input.signal
        : undefined;
  const exchange = new SocketFreeExchange(request, caller, false, peer);
  if (certificate !== undefined) exchange.clientCertificate = certificate;
  return exchange;
}

/** The empty body a copy of a used or locked request is given, and reads. */
const EMPTY_USED_BODY = new Uint8Array(0);

/**
 * The copy of the caller's `Request` that a socket-free `fetch()` serves, so
 * the handlers' header changes (`req.setHeader()`, `req.removeHeader()`,
 * `req.replaceBody()`) are made in place on a request of bunnery's own, and
 * the caller's object keeps the headers it had. Made once, at entry, so
 * `req.request` is one object for the whole exchange: the per-request state
 * kept against it (a `WeakMap` of the app's, bunnery's own) is found after a
 * header write as before it.
 *
 * The same URL without its fragment, method, signal and other members, and
 * headers of its own. The body moves to the copy unread: the caller's stream
 * is handed over (`duplex: "half"`), never buffered, so a large upload costs
 * no memory here, and the caller's `Request` is used once it has gone (Bun
 * may keep an in-memory body readable on both). A body already read or
 * locked cannot be handed over: the copy's is an empty one, read at once, so
 * the handlers find it used, as they would the caller's.
 */
function copyCallerRequest(input: Request): Request {
  const headers = new Headers(input.headers);
  const gone = input.bodyUsed || input.body?.locked === true;
  const body = gone ? EMPTY_USED_BODY : input.body;
  const url = withoutFragment(input.url);
  const copy =
    url === input.url
      ? new Request(input, {
          headers,
          body,
          // Bun needs `duplex` to take a stream as a body.
          ...(body === null || gone ? {} : { duplex: "half" }),
        })
      : new Request(url, {
          method: input.method,
          headers,
          body,
          signal: input.signal,
          redirect: input.redirect,
          ...(body === null || gone ? {} : { duplex: "half" }),
        });
  if (gone) {
    // Marks the copy's body used at once; the read itself has nothing to do.
    copy.arrayBuffer().catch(ignoreLate);
  }
  return copy;
}

/**
 * The socket peer a socket-free `fetch()` was told to report
 * ({@link FetchInit.remoteAddress}), `init`'s over the init form's; `undefined`
 * for none.
 */
function fetchPeer(
  input: FetchInput,
  init: FetchInit | undefined,
): SocketAddress | undefined {
  const address =
    init?.remoteAddress ??
    (typeof input === "object" && !isRequestLike(input) && "url" in input
      ? input.remoteAddress
      : undefined);
  if (address === undefined) {
    return undefined;
  }
  const version = typeof address === "string" ? loadNet().isIP(address) : 0;
  if (version === 0) {
    throw new TypeError(
      `fetch(): remoteAddress must be an IPv4 or IPv6 address, got ${JSON.stringify(address)}`,
    );
  }
  return { address, port: 0, family: version === 6 ? "IPv6" : "IPv4" };
}

/** A step's result that came after the caller left, with nothing to release. */
function ignoreLate(): void {}

/**
 * `url` without its fragment, as an HTTP client puts it on the wire: a client
 * never sends `#…`, so `Bun.serve` never sees one, but `new Request(url).url`
 * keeps it (as the Fetch spec requires). The first `#` of a serialized URL is
 * always the fragment's: one in the path or query is percent-encoded (`%23`),
 * and stays part of them.
 */
function withoutFragment(url: string): string {
  const hashStart = url.indexOf("#");
  return hashStart === -1 ? url : url.slice(0, hashStart);
}

/** The size of a router's static-path filter: see {@link staticKey}. */
const STATIC_KEYS = 1 << 16;

/**
 * A static path's slot in the filter: its length (mod 512) and its last
 * character (mod 128). Equal paths share it; most unequal ones do not.
 */
function staticKey(path: string): number {
  const length = path.length;
  return (
    ((length & 511) << 7) |
    (length === 0 ? 0 : path.charCodeAt(length - 1) & 127)
  );
}

/** One matched route, while {@link BunRouter.getMatchedLayers} builds layers. */
interface MatchedEntry {
  /** The route's position in `routes()`. */
  routeIndex: number;
  /** The route. */
  route: Route;
  /** What it matched. */
  matched: matchedRoute;
  /** The captured value that would not decode, when one did not. */
  decodeFailure: string | undefined;
  /** The part of the path the route's mount matched (`req.baseUrl`). */
  baseUrl: string;
  /** Whether it is a verb/`all` route handler (not middleware). */
  isRouteHandler: boolean;
  /** 0 for the router's own routes; a mounted sub-router's id otherwise. */
  routerId: number;
}

/** What {@link BunRouter.handle} and {@link BunRouter.dispatch} take. */
export interface PipelineOptions {
  /** The request's host, as routes with a `host` pattern match it. */
  requestHost: string;
  /** The request method; `HEAD` also matches GET routes. */
  requestMethod: string;
  /** The request target (path and query), as `req.originalUrl`. */
  requestUrl: string;
  /**
   * The path alone (`req.path`), when the caller has it: spares splitting it
   * back out of {@link requestUrl}. The adapters pass it.
   */
  requestPath?: string;
  /** The request the layers receive. */
  request: BunRequest;
  /** The response the layers write to. */
  response: BunResponse;
  /**
   * How long, in ms, a parked pipeline (a layer that neither responded nor
   * called `next()` yet) may wait before failing with `Request Timedout`.
   * `0` or unset waits for as long as it takes. The adapters pass their
   * request timeout.
   */
  timeout?: number;
}

/**
 * {@link PipelineOptions} for a request the adapters serve: `requestHost` and
 * `requestUrl` are read from the request when something asks for them — a
 * host-scoped route, specificity ordering, {@link BunRouter.getCacheKey} —
 * rather than built for every request. They read as the request's `host` and
 * `originalUrl`, as the plain object the adapters built before; assigning one
 * replaces it, as on a plain object.
 */
export class RequestPipelineOptions implements PipelineOptions {
  /** An assigned {@link requestHost}, replacing the request's. */
  #requestHost: string | undefined = undefined;
  /** An assigned {@link requestUrl}, replacing the request's. */
  #requestUrl: string | undefined = undefined;

  constructor(
    /** The request the layers receive. */
    public request: BunRequest,
    /** The response the layers write to. */
    public response: BunResponse,
    /** The request method (`req.method`). */
    public requestMethod: string,
    /** The path alone (`req.path`). */
    public requestPath: string,
    /** See {@link PipelineOptions.timeout}. */
    public timeout: number | undefined,
  ) {}

  /** The request's host (`req.host`), read on first use. */
  get requestHost(): string {
    return this.#requestHost ?? this.request.host;
  }

  set requestHost(value: string) {
    this.#requestHost = value;
  }

  /** The request target (`req.originalUrl`), read on first use. */
  get requestUrl(): string {
    return this.#requestUrl ?? this.request.originalUrl;
  }

  set requestUrl(value: string) {
    this.#requestUrl = value;
  }
}

/** A pipeline's result: the matched route, `true`, or `undefined` (unhandled). */
type PipelineOutcome = matchedRoute | true | undefined;

/**
 * What {@link awaitPipelineOrStream} resolves with: the pipeline's outcome,
 * or — the moment its response opens a stream — the streamed `Response`, the
 * pipeline still running behind it.
 */
export type PipelineServeOutcome =
  | { routeUsed: PipelineOutcome; stream?: undefined }
  | { stream: Response; routeUsed?: undefined };

/**
 * How {@link BunRouter.serveRequest} turns a pipeline into what it returns,
 * so that serving an asynchronous request costs the pipeline's one promise
 * and nothing on top. An adapter builds one for all its requests; each hook
 * gets the request's {@link PipelineOptions}.
 */
export interface ServeHooks<R> {
  /** The result for a pipeline that ended (`undefined`: nothing matched). */
  respond: (
    options: PipelineOptions,
    routeUsed: PipelineOutcome,
  ) => R | Promise<R>;
  /**
   * The result the moment the response opens a stream, the pipeline still
   * running behind it (a stream's headers must go out before it ends). A
   * promise (a check that holds the stream, or refuses it) settles the
   * request's result with it.
   */
  stream: (options: PipelineOptions, stream: Response) => R | Promise<R>;
  /** The error to throw or reject with for the pipeline's unhandled `error`. */
  error: (options: PipelineOptions, error: Thrown) => Thrown;
  /** An unhandled error after a stream already settled the result. */
  lateError: (options: PipelineOptions, error: Thrown) => void;
}

/**
 * One route-cache entry: the matched pipeline for each method seen on its
 * path (a null-prototype record, so any method name is a safe key).
 */
type CachedPipelines = Record<string, MatchedLayer[]>;

/**
 * The middleware chain one `ws(path, …middleware, handler)` call registered —
 * see {@link BunRouter.ws}.
 */
interface WsMiddlewareChain {
  /** The `BunWebSocket` whose handler map decides the chain's liveness. */
  socket: BunWebSocket<object | undefined>;
  /**
   * The chain route's live callbacks array — `[guard, …middleware, terminal]`.
   * A re-registration after `removeRouteHandler` splices the middleware span
   * in place, so the route (which cannot be removed) keeps its place in the
   * table.
   */
  callbacks: RouteCallback[];
}

/** Returned by `#run` when the pipeline parked on an unfinished layer. */
const PARKED: unique symbol = Symbol("parked");

/** What `#run` returns: the outcome, or {@link PARKED}. */
type RunResult = PipelineOutcome | typeof PARKED;

/** A layer the pipeline is parked on (see `#park`). */
interface ActiveWait {
  /** The layer's step, whose `next()` wakes the wait. */
  step: LayerStep;
  /** The `timeout` timer, while one runs. */
  timer: ReturnType<typeof setTimeout> | undefined;
  /** Stops watching an open stream's end, while one is watched. */
  stopStreamWatch: (() => void) | undefined;
  /** Whether the `timeout` ended the wait, before anything was sent. */
  timedOut: boolean;
}

/**
 * A pipeline that went asynchronous: created the first time a layer parks,
 * then shared by every later wait, so the whole pipeline costs one promise.
 */
interface AsyncPipeline<T> {
  /** The pipeline's promise: its outcome, or what its {@link ServeHooks} made of it. */
  promise: Promise<T>;
  /** Resolves {@link promise}. */
  resolve: (value: T | PromiseLike<T>) => void;
  /** Rejects {@link promise}. */
  reject: (error: Thrown) => void;
  /** Whether {@link promise} is settled (early, for a stream). */
  settled: boolean;
  /** The wait in progress; `undefined` while layers run. */
  wait: ActiveWait | undefined;
}

/** Placeholder for {@link PendingPipeline}'s settle functions until its executor runs. */
function unsettled(): void {}

/**
 * The {@link AsyncPipeline} a pipeline creates on its first park: every
 * field is set in the constructor, so each one has the same shape.
 */
class PendingPipeline<T> implements AsyncPipeline<T> {
  /** The pipeline's promise. */
  promise: Promise<T>;
  /** Resolves {@link promise}; set by its executor, in the constructor. */
  resolve: (value: T | PromiseLike<T>) => void = unsettled;
  /** Rejects {@link promise}; set by its executor, in the constructor. */
  reject: (error: Thrown) => void = unsettled;
  /** Whether {@link promise} is settled (early, for a stream). */
  settled = false;
  /** The wait in progress; `undefined` while layers run. */
  wait: ActiveWait | undefined = undefined;

  constructor() {
    // An executor rather than Promise.withResolvers(): a quarter of the cost
    // on Bun 1.4.2 (18 vs 62 ns).
    this.promise = new Promise((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
    });
  }
}

/** One request's progress through its layers, carried across async layers. */
interface PipelineFields {
  /** What the pipeline was started with. */
  options: PipelineOptions;
  /** The matched layers, in run order. */
  layers: MatchedLayer[];
  /** The layer running, or next to run. */
  index: number;
  /** Whether the pipeline is in error mode. */
  hasError: boolean;
  /** The error being handled, in error mode. */
  currentError: Thrown;
  /** The route handler that ran last, for the result. */
  matchedRoute: matchedRoute | undefined;
  /** Mounted sub-routers left via `next('router')`; allocated on first use. */
  exitedRouters: Set<number> | undefined;
  /** The route whose params are bound to the request; `-1` for none yet. */
  paramsBoundToRoute: number;
}

/**
 * A pipeline {@link BunRouter.dispatch} runs: its promise settles with the
 * outcome.
 */
interface DispatchState extends PipelineFields {
  /** No hooks: the promise settles with the outcome. */
  serve: undefined;
  /** Created the first time a layer parks (see `#park`). */
  async: AsyncPipeline<PipelineOutcome> | undefined;
}

/**
 * A pipeline {@link BunRouter.serveRequest} runs: its promise settles with
 * what `serve` made of it.
 */
interface ServeState<T> extends PipelineFields {
  /** What the pipeline settles with. */
  serve: ServeHooks<T>;
  /** Created the first time a layer parks (see `#park`). */
  async: AsyncPipeline<T> | undefined;
}

/** One request's progress through its layers: dispatched, or served. */
type PipelineState<T> = DispatchState | ServeState<T>;

/** What one layer did: what it passed to `next()`, and what it returned. */
interface LayerStep {
  /** Whether `next()` has been called. */
  nextCalled: boolean;
  /** The argument `next()` was called with. */
  nextArg: Thrown;
  /**
   * The layer's return value (a promise's, once it settles): for the debug
   * log, and for the return-value hint on a timeout.
   */
  returned: LayerResult;
}

/** Errors {@link BunRouter.handle} raised for a parked pipeline's timeout. */
const requestTimeoutErrors = new WeakSet<object>();

/**
 * The error a parked pipeline fails with when its `timeout` runs out — the
 * same `Request Timedout` the adapters' response wait has always raised.
 * Exported so code that holds a response on the router's behalf (@bunnery/nest's
 * before-write hook) can time out the same way: {@link isRequestTimeoutError}
 * recognises every error this returns, and nothing else.
 */
export function createRequestTimeoutError(): Error {
  const error = new Error("Request Timedout");
  requestTimeoutErrors.add(error);
  return error;
}

/**
 * Whether `error` is a parked pipeline's timeout (see
 * {@link BunRouter.handle}'s `timeout`). The adapters hand it to their final
 * error handling as they handle a timed-out response wait: without the
 * request, so it is answered as `finalhandler` would.
 */
export function isRequestTimeoutError(error: unknown): error is Error {
  return (
    typeof error === "object" &&
    error !== null &&
    requestTimeoutErrors.has(error)
  );
}

/** How a layer the pipeline was waiting on came to an end. */
type LayerWait =
  | { kind: "next" }
  | { kind: "responded" }
  | { kind: "ended" }
  | { kind: "timeout" }
  | { kind: "settled"; value: LayerResult }
  | { kind: "threw"; error: Thrown };

/** The {@link LayerWait}s with no payload, shared rather than rebuilt. */
const NEXT_CALLED: LayerWait = { kind: "next" };
const RESPONDED: LayerWait = { kind: "responded" };
const STREAM_ENDED: LayerWait = { kind: "ended" };
const TIMED_OUT: LayerWait = { kind: "timeout" };

/**
 * Whether a layer is done with the request: it called `next()`, or produced
 * a complete response. An open stream is not done — a later `next()` still
 * moves the pipeline on, as in Express.
 */
function layerFinished(step: LayerStep, response: BunResponse): boolean {
  return step.nextCalled || (response.headersSent && !response.isStreamOpen);
}

/**
 * Waits for a pipeline that went asynchronous, but no longer than until its
 * response opens a stream: resolves `{ routeUsed }` when the pipeline
 * finishes first, or `{ stream }` (the streamed `Response`) the moment a
 * stream opens — the pipeline keeps running behind it (a later `next()`, the
 * stream's end), as the headers of a stream must go out before it ends. A
 * pipeline error after that is passed to `onLateError`. Rejects with the
 * pipeline's error otherwise.
 *
 * The adapters, `fetch()` and `BunWebSocket` all serve a request this way.
 */
export function awaitPipelineOrStream(
  pipeline: Promise<matchedRoute | true | undefined>,
  response: BunResponse,
  onLateError: (error: Thrown) => void,
): Promise<
  | { routeUsed: matchedRoute | true | undefined; stream?: undefined }
  | { stream: Response; routeUsed?: undefined }
> {
  return new Promise((resolve, reject) => {
    let done = false;
    let unsubscribe: (() => void) | undefined;
    pipeline.then(
      (routeUsed) => {
        if (!done) {
          done = true;
          unsubscribe?.();
          resolve({ routeUsed });
        }
      },
      (error: unknown) => {
        if (done) {
          onLateError(error);
          return;
        }
        done = true;
        unsubscribe?.();
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the pipeline's error passes through exactly as it was raised
        reject(error);
      },
    );
    if (done) {
      return;
    }
    unsubscribe = response.onceResponded((native) => {
      if (!done && response.isStreamOpen) {
        done = true;
        resolve({ stream: native });
      }
    });
    if (done) {
      unsubscribe();
    }
  });
}

/** Whether a streamed response has ended (it started, and is no longer open). */
function streamEnded(response: BunResponse): boolean {
  return response.headersSent && !response.isStreamOpen;
}

export class BunRouter<
  /**
   * Path this router is mounted at, when it is used as a sub-router. Declared
   * on construction so routes registered here can type the mount's params:
   * `new BunRouter<"/users/:id">()`. Defaults to `""` — an unmounted router,
   * for which the mount contributes nothing.
   */
  TMountPath extends string = "",
  /**
   * Shape validated at the mount point, when a `BunValidate` middleware is
   * registered alongside this router in `use()`. Only its `query` and `body`
   * reach handlers here; see {@link MergeShape}.
   */
  TMountShape = EmptyShape,
  /**
   * Host pattern a `domain()` scoped this router to (`":tenant.example.com"`),
   * whose captures reach `req.params` alongside the path's. Set by the
   * `domain(host, (router) => …)` callback's router, and carried into a
   * `group()` inside it. Defaults to `""` — no host, no host params.
   *
   * The `host` constructor option is deliberately not inferred into it: a
   * `domain()` on such a router overrides that host at runtime, while a
   * `domain()` nested inside another keeps the outer one, and a single type
   * parameter cannot tell those two apart.
   */
  THost extends string = "",
> {
  /**
   * Phantom record of the declared mount, so `BunRouter<"/users/:id">` and an
   * unmounted `BunRouter` are structurally different types and `use()` can
   * reject a mismatch. `declare` emits no field, so nothing exists at runtime.
   */
  declare readonly __mount?: { path: TMountPath; shape: TMountShape };

  public _logger!: Logger;
  /**
   * Whether a logger was set on this router (`logger =`, `setLogger()`), as
   * opposed to the default it resolves when none is given. A mounted router
   * that set one keeps its response-check warnings (see `responseLogger`).
   */
  #ownLogger = false;
  private _bunWebSocket?: BunWebSocket;

  /**
   * The middleware chain of each `ws(path, …middleware, handler)` call, by
   * route pattern — see {@link ws}. A chain's route is never removed from the
   * route table (a router route cannot be removed); its guard stands it aside
   * while the pattern has no live handler.
   */
  #wsMiddlewareChains = new Map<string, WsMiddlewareChain>();

  /** Router-wide `101` headers — see {@link webSocketUpgradeHeaders}. */
  #webSocketUpgradeHeaders: Headers | undefined = undefined;

  /** Router-wide `ws.data` base — see {@link webSocketUpgradeData}. */
  #webSocketUpgradeData: Partial<WebSocketClientData> | undefined = undefined;

  /**
   * Upper bound on {@link routeCacheLayers} entries before FIFO eviction.
   * Set via the `routeCacheMax` constructor option; defaults to
   * {@link DEFAULT_ROUTE_CACHE_MAX}. `0` means the cache is disabled and every
   * request matches from scratch.
   */
  private readonly routeCacheMax: number;

  /**
   * Cache of the fully-resolved, request-matched pipeline for a request
   * signature (see {@link getCacheKey}). Each value is the exact array
   * {@link handle} iterates — a cache hit is a single `Map.get` with zero
   * allocation. Bounded with FIFO eviction (O(1), see {@link FifoCache}) so
   * high-cardinality paths cannot leak memory; invalidated wholesale by
   * {@link setRoute}/{@link clearRouteCache}. `undefined` when
   * `routeCacheMax` is `0`.
   */
  private routeCacheLayers: FifoCache<CachedPipelines> | undefined;

  /**
   * Finds the routes matching a path, with their captures, on a cache miss —
   * a radix tree compiled from each route's own regex (see
   * `utils/routeTree.ts`). Rebuilt lazily when the route table changes.
   */
  #routeTree = new RouteTree();

  /**
   * Whether any route was registered with a host pattern, so a matched
   * pipeline can depend on the request's host and the cache key carries it.
   */
  #hostScoped = false;

  /** Backs {@link routesVersion}: bumped on every change to the route table or a route's docs. */
  #routesVersion = 0;

  /**
   * A counter bumped whenever this router's route table changes — a route
   * registered (a verb, `use()`, a flattened sub-router mount, a `ws()`
   * route's middleware chain), a `ws()` chain revived with new middleware —
   * or a route is `.describe()`d. It only grows, starting at `0`.
   *
   * A cheap change detector for whatever derives from the routes: the dev
   * type sync (`devTypes()`, `./lib/docs`) rebuilds its documents only when it
   * moved. A sub-router's later changes are not this router's (a mount
   * copies the sub-router's routes at the time of the `use()`), and a
   * `BunWebSocket`'s socket routes have its own counter
   * (`BunWebSocket.routesVersion`).
   */
  get routesVersion(): number {
    return this.#routesVersion;
  }

  /**
   * Whether this router, or any route registered on it, opted in to an
   * undecodable body (`acceptUndecodableBody`): while `false`,
   * {@link routesUndecodableBody} answers without matching anything.
   */
  #anyUndecodableBodyOptIn = false;

  /**
   * Whether any route of this router carries a `throttle()` or a
   * `skipThrottle()`: while `true`, each pipeline records its matched layers
   * for the throttles ahead of the routes to find the route a request
   * reaches (see `recordThrottlePipeline`). `false` costs nothing.
   */
  #throttled = false;

  /**
   * The route being flattened in from another router, while
   * {@link mergeRoute} registers its copy: its `acceptUndecodableBody` and
   * `mountDepth` carry over. Consumed (reset) by {@link setRoute}.
   */
  #pendingFlattenSource: RouteRecord | undefined = undefined;

  /** The routes, in registration order: what {@link routes} returns. */
  readonly #routes: Route[] = [];

  /**
   * The route tree's answer for each path a route names literally
   * (`/users/all`, and with a trailing `/`), worked out when the table is
   * built: such a request skips the tree walk. Its routes are still matched
   * (method, host, params) and its pipeline built per request, as for any
   * path; this indexes the table, it does not cache requests. `undefined`
   * until first needed.
   */
  #staticMatches: Map<string, RouteTreeMatches> | undefined = undefined;
  /**
   * Each route's {@link RouteFacts}, by its index in `routes()`, built with
   * {@link #staticMatches}.
   */
  #routeFacts: RouteFacts[] = [];
  /**
   * {@link staticKey} of every path in {@link #staticMatches}, as one byte
   * each: a path whose key is not set is not in the map.
   */
  #staticKeys = new Uint8Array(STATIC_KEYS);
  /** {@link #routesVersion} when {@link #staticPipelines} was built. */
  #staticVersion = -1;
  /** The table's length then, so a route pushed through `routes()` rebuilds it. */
  #staticLength = -1;

  /** Allocates a fresh group id for the next `use(subRouter)` mount. */
  #nextRouterGroupId = 1;
  /**
   * Group id stamped onto routes created while a `use(subRouter)` mount is in
   * progress. `0` means "the router's own routes" (the default).
   */
  #activeRouterGroupId = 0;

  /**
   * Stamped onto the next route {@link setRoute} creates, marking it a
   * verb/`all` endpoint (vs `use` middleware). Consumed (reset) by `setRoute`.
   */
  #pendingEndpoint = false;

  /** How competing route handlers are ordered — see {@link RouteSpecificityOption}. */
  #routeSpecificity: RouteSpecificityOption;

  /**
   * The route the last verb, `all`, `any` or `add` call registered — what
   * {@link setName} names. `null` after anything else (`use`, `group`,
   * `domain`, a mount), as `@routejs/router` tracked it, so `setName`
   * after middleware throws.
   */
  #lastRoute: Route | null = null;

  /**
   * The routes (`METHOD path`) that have logged the return-value hint: it is
   * logged once per route, so a busy route does not repeat it on every
   * request.
   */
  #returnHinted: Set<string> | undefined = undefined;

  /**
   * The routes (`METHOD path`) that have logged a `returns()` warning, so
   * each logs it once rather than on every request.
   */
  #returnWarned: Set<string> | undefined = undefined;

  /** {@link views}, once given or read. */
  #views: BunViews | undefined;

  constructor(
    private localOptions?: {
      /**
       * Whether a `BunHttpAdapter` (or @bunnery/nest's adapter) routes a request
       * whose body could not be decoded to this router's routes — `415` for a
       * `Content-Encoding` it cannot decode, `400` for a corrupt stream or
       * JSON that does not parse — instead of refusing it before routing.
       * Routed, the request carries `req.body` unset and the refusal on
       * `req.bodyDecodingError`, as {@link BunRouter.fetch} routes every
       * request, so a route can authorize the caller before judging the body.
       *
       * Defaults to unset: the router does not decide, and its routes take
       * the setting of the router they are mounted in (`use(router)`,
       * `group()`, `domain()`); unset all the way up, the adapter refuses, as
       * Express's global `json()` parser does. `false` refuses even inside an
       * opted-in router. The innermost router that sets it decides, and a
       * route's own {@link acceptUndecodableBody} marker wins over both. A
       * body over its cap (`413`) is refused regardless. Read at
       * registration: set it before adding routes.
       */
      acceptUndecodableBody?: boolean;
      /**
       * The {@link BunWebSocket} that {@link BunRouter.ws} registers WebSocket
       * routes on. {@link BunRouter.setBunWebSocket} takes precedence over it.
       */
      bunWebsocket?: BunWebSocket;
      /**
       * Whether path (and host) matching is case-sensitive: with `true`,
       * `/Users` does not match `/users`. Defaults to `false`, like Express and
       * `@routejs/router`. Applies to every route registered on this router,
       * including routes flattened in by `use(router)`, `group()` and
       * `domain()` — the mounting router's setting wins over the sub-router's.
       */
      caseSensitive?: boolean;
      /**
       * Default host pattern for every route registered on this router, as in
       * `@routejs/router`: with `"api.example.com"`, routes answer only
       * requests for that host. Accepts the same patterns as {@link domain}
       * (`":tenant.example.com"`, `"*.example.com"`), and a route's own host
       * (from `domain()`) overrides it. A literal hostname is also the origin
       * {@link BunRouter.fetch} resolves a bare path against; for a pattern,
       * `fetch()` falls back to `http://localhost`.
       */
      host?: string;
      /**
       * Logs one `debug` record per pipeline layer run. Defaults to `false`;
       * the logger's level must also admit `debug`.
       */
      debug?: boolean;
      /**
       * Logger for router diagnostics. Accepts a {@link Logger} or any
       * supported logging library (pino, winston, consola, log4js, tslog,
       * bunyan, NestJS) — see {@link resolveLogger}. Defaults to a console
       * logger.
       */
      logger?: LoggerLike;
      /**
       * Upper bound on the matched-pipeline cache before FIFO eviction kicks
       * in. Defaults to {@link DEFAULT_ROUTE_CACHE_MAX} (50 000). Pass `0` to
       * disable the cache entirely (every request then matches from scratch);
       * a negative or non-numeric value falls back to the default.
       *
       * The cache is keyed by resolved path, so a route carrying an id needs
       * one entry per distinct id seen. Size this above the number of distinct
       * paths in flight, or set `0` — a value between the two means every
       * request misses *and* pays eviction.
       */
      routeCacheMax?: number;
      /**
       * How competing route handlers are ordered. Defaults to `false` —
       * registration order, like Express. See {@link RouteSpecificityOption}.
       */
      routeSpecificity?: RouteSpecificityOption;
      /**
       * The application's views — Express's `views` / `view engine` /
       * `view cache` settings, engines and `app.locals` — that `res.render`
       * renders through; see {@link BunRouter.views}. Defaults to a
       * {@link BunViews} of its own, created on first use.
       */
      views?: BunViews;
      /**
       * Runtime response checks for the validators on this router's routes
       * that declare `responses` but no `responseValidation` of their own:
       * `"off"` (the default), `"warn"` or `"error"`. The most specific
       * setting wins: a validator's own, then the innermost router that set
       * one (a mounted router over its parent, the adapter last). Read at
       * registration, like every router option here: set it before adding
       * routes. A route whose validators declare no `responses` is never
       * checked, whatever this says.
       */
      responseValidation?: ResponseValidationMode;
      /**
       * What a passing buffered JSON body is sent as:
       * `"parsed"` sends the schema's output, `"as-sent"` (the default) the
       * handler's value, for the validators on this router's routes that
       * declare `responses` but no `responseOutput` of their own. The most
       * specific setting wins, as for {@link responseValidation}. Read at
       * registration: set it before adding routes.
       */
      responseOutput?: ResponseOutputMode;
      /**
       * Statuses every route on this router may answer without declaring
       * them itself — a validator's own `400`, an auth `401`, the error
       * handler's `500` — in `validate()`'s `responses` form. Merged under
       * each validator's `responses` (per status and part, the validator
       * winning), and under a mounted router's own `commonResponses` (the
       * inner router winning). Only routes whose validators declare
       * `responses` are checked. A declaration that is not a response table
       * throws a `TypeError` here. Read at registration.
       */
      commonResponses?: ResponseSchemas;
      /**
       * Which proxies in front of the app to believe about the client, as
       * Express 5's `trust proxy`: `false` (the default), `true`, a hop
       * count, addresses/ranges/presets, or a function (see
       * {@link TrustProxyOption}). Applies to the requests this router
       * builds itself — {@link fetch}, and a dedicated WebSocket server
       * whose `bunRequestOpts` do not set it; an adapter applies its own to
       * every request. A value proxy-addr refuses throws a `TypeError` here.
       */
      trustProxy?: TrustProxyOption;
      /**
       * A single-value client address header (`"cf-connecting-ip"`),
       * believed only when {@link trustProxy} trusts the whole chain; see
       * the request option of the same name. Defaults to none.
       */
      clientIpHeader?: string;
      /**
       * The most `X-Forwarded-For` entries a request reads, closest first;
       * the entries to their left are ignored by `ip`, `ips`, `proxyChain`
       * and `clientAddress` alike. `undefined` (the default) reads them all,
       * as Express does. See the request option of the same name; applies
       * where {@link trustProxy} does, and on an adapter wins over
       * `request.maxForwardedHops`. A value that is not a whole number from
       * `0` up throws a `TypeError` here.
       */
      maxForwardedHops?: number;
      /**
       * Throttles every request this router runs: a `throttle()` built from
       * these options (or the `throttle()` middleware given) is registered
       * as the router's first middleware, ahead of every route, every other
       * middleware and the not-found handlers, so a request no route handles
       * counts too. A route's own `throttle()` with a limit of the same name
       * overrides that limit for the route, and `skipThrottle()` turns it off
       * there. Its scope defaults to `"global"` (one count per client across
       * the router); `scope: "route"` counts each route apart, as
       * `@nestjs/throttler` does. Default: none.
       */
      throttle?: ThrottleHandler | ThrottleOptions;
    },
  ) {
    this.#views = localOptions?.views;
    // Compiled here so a bad value fails at startup.
    compileTrustProxy(localOptions?.trustProxy);
    this.#trustProxy = localOptions?.trustProxy;
    this.#clientIpHeader = localOptions?.clientIpHeader;
    this.#maxForwardedHops = checkMaxForwardedHops(
      localOptions?.maxForwardedHops,
    );

    // `0` disables the cache; a positive value caps it; anything else
    // (negative, non-numeric, absent) falls back to the default.
    const max = localOptions?.routeCacheMax;
    if (isNumeric(max)) {
      const parsed = Math.floor(Number(max));
      this.routeCacheMax = parsed >= 0 ? parsed : DEFAULT_ROUTE_CACHE_MAX;
    } else {
      this.routeCacheMax = DEFAULT_ROUTE_CACHE_MAX;
    }
    this.routeCacheLayers =
      this.routeCacheMax > 0
        ? new FifoCache<CachedPipelines>(this.routeCacheMax, {
            // One-off paths (a fresh id per request) would fill it with
            // entries never read again; see FifoCache's admission.
            admission: true,
            maxBytes: ROUTE_CACHE_MAX_BYTES,
            maxEntryBytes: routeCacheEntryBytes(
              "x".repeat(ROUTE_CACHE_MAX_PATH_LENGTH),
            ),
            sizeOf: routeCacheEntryBytes,
            secondChance: true,
          })
        : undefined;

    this.#routeSpecificity = localOptions?.routeSpecificity ?? false;
    this.#anyUndecodableBodyOptIn =
      localOptions?.acceptUndecodableBody === true;

    // Checked here, so a bad value fails at startup rather than per request.
    const mode = localOptions?.responseValidation;
    if (mode !== undefined && !RESPONSE_VALIDATION_MODES.includes(mode)) {
      throw new TypeError(
        `BunRouter: responseValidation must be "off", "warn" or "error"`,
      );
    }
    const output = localOptions?.responseOutput;
    if (output !== undefined && output !== "as-sent" && output !== "parsed") {
      throw new TypeError(
        `BunRouter: responseOutput must be "as-sent" or "parsed"`,
      );
    }
    const common = localOptions?.commonResponses;
    this.#commonResponses =
      common === undefined
        ? undefined
        : readOutboundDef(common, "BunRouter: commonResponses");

    // Last, so a bad option above fails first; first in the chain, since no
    // route exists yet.
    const throttleOption = localOptions?.throttle;
    if (throttleOption !== undefined) {
      this.use(toThrottleHandler(throttleOption));
    }
  }

  /** The `commonResponses` option, checked and compiled; `undefined` without one. */
  readonly #commonResponses: OutboundDef | undefined;

  /** {@link trustProxy}'s value. */
  #trustProxy: TrustProxyOption | undefined;
  /** {@link clientIpHeader}'s value. */
  #clientIpHeader: string | undefined;
  /** {@link maxForwardedHops}'s value. */
  readonly #maxForwardedHops: number | undefined;

  /**
   * The most `X-Forwarded-For` entries a request reads (the
   * `maxForwardedHops` option); `undefined` for no bound, as Express. Fixed
   * at construction: a trust setting is configuration, not something a
   * request can change.
   */
  get maxForwardedHops(): number | undefined {
    return this.#maxForwardedHops;
  }

  /**
   * Which proxies to believe about the client (the `trustProxy` option), as
   * Express's `trust proxy` setting; `undefined` when never set, which
   * trusts nothing. Setting it compiles the value, so a bad one throws a
   * `TypeError` and changes nothing. On an adapter it is the adapter's
   * setting, applied to every request from the next one on.
   */
  get trustProxy(): TrustProxyOption | undefined {
    return this.#trustProxy;
  }

  set trustProxy(value: TrustProxyOption | undefined) {
    compileTrustProxy(value);
    this.#trustProxy = value;
    this.onProxyTrustChange();
  }

  /**
   * The single-value client address header (the `clientIpHeader` option),
   * believed only when {@link trustProxy} trusts the whole chain;
   * `undefined` for none.
   */
  get clientIpHeader(): string | undefined {
    return this.#clientIpHeader;
  }

  set clientIpHeader(value: string | undefined) {
    this.#clientIpHeader = value;
    this.onProxyTrustChange();
  }

  /**
   * The request options carrying this router's {@link trustProxy},
   * {@link clientIpHeader} and {@link maxForwardedHops}, only those set: spread into the options of a
   * request the router builds.
   */
  protected proxyTrustRequestOptions(): {
    trustProxy?: TrustProxyOption;
    clientIpHeader?: string;
    maxForwardedHops?: number;
  } {
    return {
      ...(this.#trustProxy !== undefined
        ? { trustProxy: this.#trustProxy }
        : {}),
      ...(this.#clientIpHeader !== undefined
        ? { clientIpHeader: this.#clientIpHeader }
        : {}),
      ...(this.#maxForwardedHops !== undefined
        ? { maxForwardedHops: this.#maxForwardedHops }
        : {}),
    };
  }

  /**
   * Called after {@link trustProxy} or {@link clientIpHeader} is set; an
   * adapter copies them into its request options here.
   */
  protected onProxyTrustChange(): void {}

  /**
   * The application's views — where templates live, the default engine,
   * the registered engines, `app.locals` and the view cache, as Express's
   * view settings — which `res.render` renders through. Every response this
   * router builds carries this one instance, so its cache and locals are
   * shared across requests: those of {@link fetch}, of a `BunWebSocket`'s
   * dedicated server serving this router and, on a `BunHttpAdapter`, of
   * every request it serves and of its error handlers.
   *
   * The `views` constructor option, else a default {@link BunViews}
   * (templates under `./views`, no default engine) created on first read.
   * A router mounted with `use()` renders with the views of the router
   * serving the request, not its own — as an Express `Router` has no
   * settings of its own.
   */
  get views(): BunViews {
    return (this.#views ??= new BunViews());
  }

  /**
   * Sets how competing route handlers are ordered (see
   * {@link RouteSpecificityOption}) and drops the matched-pipeline cache so
   * the new ordering takes effect immediately.
   */
  setRouteSpecificity(value: RouteSpecificityOption): this {
    this.#routeSpecificity = value ?? false;
    this.clearRouteCache();
    return this;
  }

  /**
   * The router's logger, resolved once on first use: the constructor option
   * when given (adapted from pino/winston/console/... by
   * {@link resolveLogger}), else a default console logger.
   */
  get logger(): Logger {
    this._logger ??= resolveLogger(this.localOptions?.logger);
    return this._logger;
  }

  /** Replaces the logger. Accepts any {@link LoggerLike}. */
  set logger(logger: LoggerLike) {
    this._logger = resolveLogger(logger);
    this.#ownLogger = true;
  }

  /** Replaces the logger and returns the router, for chaining. */
  setLogger(logger: LoggerLike) {
    this.logger = logger;
    return this;
  }

  setBunWebSocket(bunWebSocket: BunWebSocket) {
    this._bunWebSocket = bunWebSocket;
  }

  /**
   * Router-wide headers for the `101` of every WebSocket upgrade this router
   * is the source of defaults for: its own `ws()` routes (wherever the route
   * was registered — see {@link ws}), and a bare `res.upgradeToWebsocket()`
   * in a request this router's {@link handle} runs. The lowest header layer:
   * `res.webSocketUpgradeHeaders`, then the route's `onUpgrade` headers or
   * `upgradeToWebsocket`'s `options.headers`, replace them per header name.
   * Read at upgrade time, so a change applies to the next upgrade.
   * Accepts any `HeadersInit` (copied); reads back as a `Headers`, or
   * `undefined` when none are set (the default). Assign `undefined` to clear.
   */
  get webSocketUpgradeHeaders(): Headers | undefined {
    return this.#webSocketUpgradeHeaders;
  }

  set webSocketUpgradeHeaders(headers: Bun.HeadersInit | undefined) {
    this.#webSocketUpgradeHeaders =
      headers === undefined ? undefined : new Headers(headers);
  }

  /** Sets {@link webSocketUpgradeHeaders} and returns the router, for chaining. */
  setWebSocketUpgradeHeaders(headers: Bun.HeadersInit | undefined): this {
    this.webSocketUpgradeHeaders = headers;
    return this;
  }

  /**
   * Router-wide base for `ws.data`, for the same upgrades as
   * {@link webSocketUpgradeHeaders}: merged shallowly over the data built from
   * the request, then `res.webSocketUpgradeData` over it (later wins per key),
   * then an `onUpgrade` hook's `custom`. Ignored where the data is given
   * outright — `res.upgradeToWebsocket(data)` or a hook's `data`. A `ws()`
   * route's `route`/`params`/`port` always come from its match. `custom` is
   * not type-checked against a route's `TCustom`. Stored as a shallow copy;
   * `undefined` (the default) clears it.
   */
  get webSocketUpgradeData(): Partial<WebSocketClientData> | undefined {
    return this.#webSocketUpgradeData;
  }

  set webSocketUpgradeData(data: Partial<WebSocketClientData> | undefined) {
    this.#webSocketUpgradeData = data === undefined ? undefined : { ...data };
  }

  /** Sets {@link webSocketUpgradeData} and returns the router, for chaining. */
  setWebSocketUpgradeData(
    data: Partial<WebSocketClientData> | undefined,
  ): this {
    this.webSocketUpgradeData = data;
    return this;
  }

  getBunWebsocket() {
    return this._bunWebSocket || this.localOptions?.bunWebsocket;
  }

  setRoute(option: RouteConstructorOption) {
    // Consume the endpoint flag up-front so a thrown duplicate-name error
    // cannot leak it onto the next route registered.
    const isEndpoint = this.#pendingEndpoint;
    this.#pendingEndpoint = false;
    const flattenSource = this.#pendingFlattenSource;
    this.#pendingFlattenSource = undefined;

    const routes = this.routes();
    if (option.name) {
      if (routes.some((route) => route.name === option.name)) {
        throw new Error(`Route with name "${option.name}" already exists.`);
      }
    }

    // The router's `caseSensitive` and `host` apply unless the route brings
    // its own.
    const caseSensitive =
      option.caseSensitive ?? this.localOptions?.caseSensitive ?? false;

    // Each path is decided once (`compileRoutePath`): path-to-regexp 8's
    // semantics, compiled here (Express mode); routejs's syntax, compiled by
    // routejs with named wildcards bridged; or a `PathSyntaxError` now, as
    // Express throws at registration. The path (a route) is compiled whole,
    // the group (a mount) as a prefix.
    const pathPlan: RoutePathPlan | undefined = option.path
      ? compileRoutePath(option.path, { end: true, sensitive: caseSensitive })
      : undefined;
    const groupPlan: RoutePathPlan | undefined = hasGroupPlan(option.group)
      ? compileRoutePath(option.group, { end: false, sensitive: caseSensitive })
      : undefined;
    const routejsPath = routejsSource(option.path, pathPlan);
    const routejsGroup = routejsSource(option.group, groupPlan);

    let route: RouteWithGroup;
    try {
      route = new RouteClass({
        ...option,
        path: routejsPath,
        group: routejsGroup,
        host: option.host ?? this.localOptions?.host,
        caseSensitive,
      });
    } catch (error) {
      // routejs's own rejection of a routejs-mode path, as path-to-regexp's.
      throw (
        readRejectedPath(error, routejsPath, pathPlan) ??
        readRejectedPath(error, routejsGroup, groupPlan) ??
        error
      );
    }
    // The paths as written: what a flatten re-joins, and what `route.path`
    // reads (a comparator, `matched.path`).
    route.path = option.path ?? null;
    route.group = option.group;

    if (option.path) {
      applyPlan(route, pathPlan);
    } else {
      // A route without a `path` is middleware, compiled as a *prefix* of its
      // group. routejs rebuilds its prefix regex from the exact one's
      // `source` with no flags, so the `i` is lost and `use("/Admin")` would
      // refuse `/admin/x` however `caseSensitive` is set. Express 5 applies
      // the setting to `use()` prefixes and routes alike, so restore it.
      route.pathRegexp = withCaseSensitivity(route.pathRegexp, caseSensitive);
      applyPlan(route, groupPlan);
    }
    // `req.baseUrl` comes from the route's mount prefix. Middleware already
    // compiled `group` as a prefix regex; a route handler compiled its full
    // path instead, so its prefix gets a regex of its own.
    route.baseUrlRegexp =
      option.group == null
        ? null
        : option.path == null
          ? route.pathRegexp
          : groupPlan?.mode === "express"
            ? groupPlan.compiled.regexp
            : routejsPrefix(routejsGroup, groupPlan, caseSensitive);
    route.paramCount = new Set(route.params ?? []).size;
    // Stamp the active mount's group id (0 = this router's own routes) so
    // `next('router')` can later identify and skip a whole mounted sub-router.
    route.routerGroupId = this.#activeRouterGroupId;
    // Mark verb/`all` endpoints so specificity ordering and param-binding
    // treat them as route handlers, not `use` middleware.
    route.isEndpoint = isEndpoint;
    // Whether an adapter routes an undecodable body here: the route's own
    // marker, else what the innermost router that decided said (the source
    // route carries it across a flatten), else this router's option.
    const acceptsUndecodable = hasUndecodableBodyMarker(route.callbacks)
      ? true
      : (flattenSource?.acceptUndecodableBody ??
        this.localOptions?.acceptUndecodableBody);
    if (acceptsUndecodable !== undefined) {
      route.acceptUndecodableBody = acceptsUndecodable;
      if (acceptsUndecodable) {
        this.#anyUndecodableBodyOptIn = true;
      }
    }
    if (flattenSource !== undefined) {
      route.mountDepth = (flattenSource.mountDepth ?? 0) + 1;
    }
    this.#noteThrottles(route.callbacks, isEndpoint);
    this.#bindResponseSettings(route, flattenSource);
    if (route.hostRegexp) {
      this.#hostScoped = true;
    }
    routes.push(route);
    // Only a route handler can be named — see `setName`.
    this.#lastRoute = isEndpoint ? route : null;
    // The route table changed — drop the matched-pipeline cache so a route
    // registered after the first request is still picked up, and the route
    // tree so the lookup finds it.
    if (this.routeCacheLayers?.size) {
      this.routeCacheLayers.clear();
    }
    this.#routeTree.invalidate();
    this.#routesVersion++;
    return this;
  }

  /**
   * Notes a route's `throttle()` and `skipThrottle()` callbacks: the router
   * then records each pipeline's layers for them, and gives each throttle
   * its logger. A `skipThrottle()` registered as middleware skips nothing,
   * which is said once.
   */
  #noteThrottles(
    callbacks: readonly RouteCallback[],
    isEndpoint: boolean,
  ): void {
    for (const callback of callbacks) {
      if (!isThrottleCallback(callback)) continue;
      this.#throttled = true;
      bindThrottleLogger(callback, () => this.logger);
      if (!isEndpoint && isSkipThrottleMarker(callback)) {
        this.logger.warn(
          "skipThrottle() registered as middleware (use) skips nothing: put it among a route's own callbacks",
        );
      }
    }
  }

  /**
   * Carries this router's `responseValidation` and `commonResponses` onto a
   * route (the innermost router's winning, as for `acceptUndecodableBody`),
   * and binds each validator among its callbacks that declares `responses`
   * to them, so that a validator knows its router's settings without any
   * per-request lookup. A route without such a validator is left as it is.
   */
  #bindResponseSettings(
    route: RouteWithGroup,
    flattenSource: RouteRecord | undefined,
  ): void {
    const mode =
      flattenSource?.responseValidation ??
      this.localOptions?.responseValidation;
    if (mode !== undefined) {
      route.responseValidation = mode;
    }
    const output =
      flattenSource?.responseOutput ?? this.localOptions?.responseOutput;
    if (output !== undefined) {
      route.responseOutput = output;
    }
    const inner = flattenSource?.commonResponses;
    const own = this.#commonResponses;
    const common =
      own === undefined ? inner : inner === undefined ? [own] : [own, ...inner];
    if (common !== undefined) {
      route.commonResponses = common;
    }
    // The innermost router that set a logger keeps its warnings, as its
    // `responseValidation` wins; with none, this router's logger.
    const ownLogger =
      this.#ownLogger || this.localOptions?.logger !== undefined
        ? (): Logger => this.logger
        : undefined;
    const responseLogger = flattenSource?.responseLogger ?? ownLogger;
    if (responseLogger !== undefined) {
      route.responseLogger = responseLogger;
    }
    const callbacks = route.callbacks;
    if (!Array.isArray(callbacks)) {
      return;
    }
    const tables = returnsTables(route, callbacks);
    let bound: RouteCallback[] | undefined;
    for (let i = 0; i < callbacks.length; i++) {
      const callback = callbacks[i];
      const binding = responseBindingOf(callback);
      if (binding === undefined) {
        continue;
      }
      bound ??= [...callbacks];
      if (tables === undefined) {
        bound[i] = binding.bind({
          mode,
          output,
          common: common ?? [],
          logger: responseLogger ?? ((): Logger => this.logger),
        });
      } else if (returnsTableOf(callback) !== undefined) {
        // A validator declaring responses checks the route's `returns()`
        // tables with its own (plan §6.5): the handler goes unwrapped.
        bound[i] = unwrapReturnsHandler(callback);
      } else {
        bound[i] = binding.bind({
          mode,
          output,
          common: [...(common ?? []), ...tables],
          logger: responseLogger ?? ((): Logger => this.logger),
        });
      }
    }
    if (bound !== undefined) {
      route.callbacks = bound;
    }
  }

  private getFormattedSetRouteOption(
    option: Pick<RouteConstructorOption, "host" | "method" | "group">,
    route: RouteRecord,
  ) {
    return {
      host: option?.host || route.host,
      method: option?.method || route.method,
      path: option?.group
        ? route.path
          ? joinMountPath(option.group, route.path)
          : null
        : route.path,
      callbacks: route.callbacks,
      group: option.group
        ? joinMountPath(option.group, route.group ?? "")
        : route.group,
      name: route.name,
    };
  }

  private mergeRoute(option: {
    callbacks: MergeItem[] | RouteSource;
    group?: string | null;
    host?: string | null;
    method?: string | string[] | null;
  }) {
    if (isRouteSource(option.callbacks)) {
      option.callbacks.routes().forEach((route) => {
        const opts = this.getFormattedSetRouteOption(option, route);
        // Preserve the source route's verb/`all` endpoint status across the
        // flatten so specificity ordering and param binding still treat it
        // correctly.
        this.#pendingEndpoint = isEndpointRoute(route);
        // …and its undecodable-body setting and mount depth.
        this.#pendingFlattenSource = route;
        this.setRoute(opts);
      });
    } else if (Array.isArray(option.callbacks)) {
      for (const route of option.callbacks) {
        if (isRouteRecord(route)) {
          const opts = this.getFormattedSetRouteOption(option, route);
          this.#pendingEndpoint = isEndpointRoute(route);
          this.#pendingFlattenSource = route;
          this.setRoute(opts);
        } else if (Array.isArray(route) || isRouteSource(route)) {
          this.mergeRoute({
            ...option,
            callbacks: route,
          });
        } else {
          // A route's callbacks: the route refuses a list holding anything
          // but functions.
          const callbacks = option.callbacks;
          if (!isCallbackList(callbacks)) {
            throw new TypeError(
              "middleware callback accepts only function as an argument",
            );
          }
          this.setRoute({
            group: option.group,
            host: option.host,
            method: option.method,
            callbacks,
          });
          break;
        }
      }
    }

    // As in `@routejs/router`: a merge registers no nameable route, so a
    // following `setName()` throws rather than renaming a flattened route.
    this.#lastRoute = null;
    return this;
  }

  /**
   * Registers a WebSocket route: a `GET` upgrade request for `path` is upgraded
   * and its connection dispatched to `handler`.
   *
   * The route is added through the attached {@link BunWebSocket} (the
   * `bunWebsocket` option, or {@link setBunWebSocket}) — on *its* router,
   * which is not necessarily this one; a {@link BunHttpAdapter} attaches its
   * own. The upgrade route is in place when this returns.
   *
   * **Middleware.** Every *function* between `path` and `handler` is
   * middleware: `ws(path, …middleware, handler, options?)` registers the chain
   * as a real `GET` route on this router, ahead of the upgrade route — so the
   * middleware runs before the upgrade answers, and `req.params` is bound for
   * it, which a `use()` middleware never gets. A middleware that responds (a
   * `401` from an auth check) ends the request; one that calls `next()` hands
   * on. Being a `GET` route, the chain runs for a **plain GET** to the path
   * too: an auth middleware refuses it there (a `401`, not a `404`), and one
   * that passes it through leaves the request to whatever matches next, or a
   * `404`. A `ValidatorMiddleware` in the chain types the middleware that
   * follows it, as on the verb methods.
   *
   * {@link BunWebSocket.removeRouteHandler} stands the chain aside with the
   * socket route: while `path` has no live handler the chain's first callback
   * skips the rest (`next("route")`), so no middleware is left answering plain
   * GETs. Registering the path again revives both — the chain with the new
   * call's middleware, the upgrade route with the new call's options — while a
   * pattern that is still live keeps the middleware and options it was first
   * registered with. A path has one middleware route however often it is
   * registered.
   *
   * `options.onUpgrade` is the route's {@link WebSocketUpgradeHook}: its
   * `custom` becomes `ws.data.custom`, its `headers` go out on the `101`, and
   * its `data` replaces `ws.data` (with `route`/`params`/`port` filled in from
   * the match where it leaves them out). It replaces the `BunWebSocket`'s
   * instance-wide `onUpgrade` for this route.
   *
   * The router-wide {@link webSocketUpgradeHeaders} and
   * {@link webSocketUpgradeData} that apply are **this** router's — the one
   * `ws()` was called on — even when the route lands on another router, or
   * this one is mounted in another with `use()`.
   *
   * `TCustom` is the type of `ws.data.custom`. On a `BunHttpAdapter` it
   * defaults to the adapter's WebSocket data type; on a bare router it is
   * inferred from the hook's `custom`, or given explicitly:
   * `router.ws<{ userId: string }>("/chat", handler, { onUpgrade })`. With
   * neither it stays `unknown`: nothing says what the data holds.
   *
   * @param path Route pattern, e.g. `/rooms/:id`.
   * @param handler Bun's `WebSocketHandler` for the route's connections.
   * @param options Per-route {@link WebSocketRouteOptions}. Default: none.
   * @throws Error when no `BunWebSocket` is attached — registering a route
   *   that could never upgrade would otherwise fail silently.
   * @throws TypeError when `handler` is not a handler object, or an argument
   *   fits none of the chain's positions.
   */
  ws<TCustom extends object | undefined = object | undefined>(
    path: string,
    handler: WebSocketHandler<WebSocketClientData<TCustom>>,
    options?: WebSocketRouteOptions<TCustom>,
  ): this;
  /**
   * Registers a WebSocket route whose third argument maps the upgrade request
   * to `ws.data.custom`. The function's result is always `custom`, whatever
   * its shape — `{ data, headers }` included — and `TCustom` is inferred from
   * it. With middleware the mapping function still comes *after* the handler:
   * `ws(path, …middleware, handler, customDataToWsClientFn)`.
   *
   * @deprecated Pass `{ onUpgrade }` returning `{ custom }` instead.
   */
  ws<TCustom extends object | undefined = object | undefined>(
    path: string,
    handler: WebSocketHandler<WebSocketClientData<TCustom>>,
    customDataToWsClientFn: WebSocketCustomDataFn<TCustom>,
  ): this;
  /* --- typed middleware-chain overloads (hand-written, mirroring the
   * generated verb blocks': one shape position, the validator immediately
   * before the typed middleware — see scripts/generate-verb-overloads.ts) --- */
  ws<
    TPath extends string,
    TCustom extends object | undefined = object | undefined,
    TShape = EmptyShape,
  >(
    path: TPath,
    handler: MountedHandler<"", EmptyShape, TPath, TShape>,
    wsHandler: WebSocketHandler<WebSocketClientData<TCustom>>,
    options?: WebSocketRouteOptions<TCustom>,
  ): this;
  ws<
    TPath extends string,
    TCustom extends object | undefined = object | undefined,
    TShape = EmptyShape,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: MountedHandler<"", EmptyShape, TPath, TShape>,
    wsHandler: WebSocketHandler<WebSocketClientData<TCustom>>,
    options?: WebSocketRouteOptions<TCustom>,
  ): this;
  ws<
    TPath extends string,
    TCustom extends object | undefined = object | undefined,
    TShape = EmptyShape,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: MountedHandler<"", EmptyShape, TPath, TShape>,
    wsHandler: WebSocketHandler<WebSocketClientData<TCustom>>,
    options?: WebSocketRouteOptions<TCustom>,
  ): this;
  ws<
    TPath extends string,
    TCustom extends object | undefined = object | undefined,
    TShape = EmptyShape,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: MountedHandler<"", EmptyShape, TPath, TShape>,
    wsHandler: WebSocketHandler<WebSocketClientData<TCustom>>,
    options?: WebSocketRouteOptions<TCustom>,
  ): this;
  ws<
    TPath extends string,
    TCustom extends object | undefined = object | undefined,
    TShape = EmptyShape,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: MountedHandler<"", EmptyShape, TPath, TShape>,
    wsHandler: WebSocketHandler<WebSocketClientData<TCustom>>,
    options?: WebSocketRouteOptions<TCustom>,
  ): this;
  ws<
    TPath extends string,
    TCustom extends object | undefined = object | undefined,
    TShape = EmptyShape,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: MountedHandler<"", EmptyShape, TPath, TShape>,
    wsHandler: WebSocketHandler<WebSocketClientData<TCustom>>,
    options?: WebSocketRouteOptions<TCustom>,
  ): this;
  ws<
    TPath extends string,
    TCustom extends object | undefined = object | undefined,
    TShape = EmptyShape,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: MountedHandler<"", EmptyShape, TPath, TShape>,
    wsHandler: WebSocketHandler<WebSocketClientData<TCustom>>,
    options?: WebSocketRouteOptions<TCustom>,
  ): this;
  ws<
    TPath extends string,
    TCustom extends object | undefined = object | undefined,
    TShape = EmptyShape,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: MountedHandler<"", EmptyShape, TPath, TShape>,
    wsHandler: WebSocketHandler<WebSocketClientData<TCustom>>,
    options?: WebSocketRouteOptions<TCustom>,
  ): this;
  ws<
    TPath extends string,
    TCustom extends object | undefined = object | undefined,
    TShape = EmptyShape,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: MountedHandler<"", EmptyShape, TPath, TShape>,
    wsHandler: WebSocketHandler<WebSocketClientData<TCustom>>,
    options?: WebSocketRouteOptions<TCustom>,
  ): this;
  ws<
    TPath extends string,
    TCustom extends object | undefined = object | undefined,
    TShape = EmptyShape,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: MountedHandler<"", EmptyShape, TPath, TShape>,
    wsHandler: WebSocketHandler<WebSocketClientData<TCustom>>,
    options?: WebSocketRouteOptions<TCustom>,
  ): this;
  /**
   * The chain form without validator typing: the functions before the handler
   * object are middleware, the trailing argument (when given) the options or
   * the deprecated mapping function. (A tuple union rather than one optional
   * trailing element: TypeScript allows no optional element after a rest.)
   */
  ws<TCustom extends object | undefined = object | undefined>(
    path: string,
    ...chain:
      | [
          ...middleware: RouterHandler[],
          handler: WebSocketHandler<WebSocketClientData<TCustom>>,
        ]
      | [
          ...middleware: RouterHandler[],
          handler: WebSocketHandler<WebSocketClientData<TCustom>>,
          fnOrOptions:
            WebSocketRouteOptions<TCustom> | WebSocketCustomDataFn<TCustom>,
        ]
  ): this;
  ws<TCustom extends object | undefined = object | undefined>(
    path: string,
    ...args: (RouteCallback | object | undefined)[]
  ): this {
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- ws()'s arguments by position, as its overloads type them; the router's BunWebSocket serves each route under that route's custom data
    const bunWebSocket = this.getBunWebsocket() as
      BunWebSocket<TCustom> | undefined;
    if (!bunWebSocket) {
      throw new Error(
        `ws("${path}"): no BunWebSocket is attached to this router. Pass the ` +
          "`bunWebsocket` option or call setBunWebSocket() first, or register " +
          "the route on a BunHttpAdapter.",
      );
    }

    // After `path`: every function up to the first object is middleware, the
    // first object is the handler, and one trailing argument is allowed — an
    // object the route's options, a function the deprecated
    // `customDataToWsClientFn`.
    const middleware: RouteCallback[] = [];
    let handler: WebSocketHandler<WebSocketClientData<TCustom>> | undefined;
    let fnOrOptions:
      | WebSocketRouteOptions<TCustom>
      | WebSocketCustomDataFn<TCustom>
      | undefined;
    for (const arg of args) {
      if (handler === undefined) {
        if (isRouteCallback(arg)) {
          middleware.push(arg);
          continue;
        }
        if (isObject(arg)) {
          // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- ws()'s arguments by position, as its overloads type them; the router's BunWebSocket serves each route under that route's custom data
          handler = arg as WebSocketHandler<WebSocketClientData<TCustom>>;
          continue;
        }
        throw new TypeError(
          `ws("${path}"): expected a middleware function or the handler ` +
            `object, got ${arg === null ? "null" : typeof arg}.`,
        );
      }
      if (fnOrOptions !== undefined || (!isObject(arg) && !isFunction(arg))) {
        throw new TypeError(
          `ws("${path}"): unexpected argument after the handler — one ` +
            "trailing options object (or deprecated mapping function) is " +
            "allowed.",
        );
      }
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- ws()'s arguments by position, as its overloads type them; the router's BunWebSocket serves each route under that route's custom data
      fnOrOptions = arg as
        WebSocketRouteOptions<TCustom> | WebSocketCustomDataFn<TCustom>;
    }
    if (handler === undefined) {
      throw new TypeError(`ws("${path}"): the handler must be an object.`);
    }
    // A handler that logs (a channel's) logs through this router's logger.
    mountHookOf(handler)?.mounted(() => this.logger);

    // The chain route goes in first, so its layers run ahead of the upgrade
    // route's. A call without middleware registers nothing — unless the path
    // has a chain from before, which a revival then replaces with none.
    if (middleware.length > 0 || this.#wsMiddlewareChains.has(path)) {
      this.#setWsMiddlewareChain(path, middleware, bunWebSocket);
    }

    // `setRouteHandler` is async but registers the route before its first
    // await, so the route exists once this returns. Its promise is still
    // observed, so a failure is logged rather than becoming an unhandled
    // rejection.
    // `this` is where the router-wide upgrade defaults come from, not the
    // socket's router the route is registered on.
    bunWebSocket
      .setRouteHandler(path, handler, fnOrOptions, this)
      .catch((error: unknown) => {
        this.logger.error("ws(): failed to register the WebSocket route", {
          error: readError(error),
          path,
        });
      });

    return this;
  }

  /**
   * Registers (or revives) the `GET` middleware route of a {@link ws} call.
   * One route per path, whose callbacks are `[guard, …middleware, terminal]`:
   *
   * - the **guard** stands the whole route aside (`next("route")`) while the
   *   pattern has no live handler — after `removeRouteHandler`, so no
   *   middleware is left answering plain GETs once the socket route is gone;
   * - the **terminal** `next()` hands a passed-through request on, to the
   *   upgrade route for an upgrade and to a later route or a 404 for a plain
   *   GET.
   *
   * A live pattern keeps the chain it was registered with, as the upgrade
   * route keeps its first options. A re-registration after removal replaces
   * the route's middleware in place — the route itself cannot be removed —
   * and clears the matched-pipeline cache, whose layers captured the old
   * chain's callbacks.
   */
  #setWsMiddlewareChain(
    path: string,
    middleware: RouteCallback[],
    bunWebSocket: BunWebSocket<object | undefined>,
  ): void {
    const existing = this.#wsMiddlewareChains.get(path);
    if (existing !== undefined) {
      if (bunWebSocket.hasRouteHandler(path)) {
        // Live: another handler joins the pattern, and the chain stays as it
        // was registered — as the upgrade route keeps its first options.
        return;
      }
      existing.socket = bunWebSocket;
      existing.callbacks.splice(
        1,
        existing.callbacks.length - 2,
        ...middleware,
      );
      this.clearRouteCache();
      this.#routesVersion++;
      return;
    }

    const chain: WsMiddlewareChain = { socket: bunWebSocket, callbacks: [] };
    const guard: RouterHandler = (_req, _res, next) => {
      if (chain.socket.hasRouteHandler(path)) {
        next();
        return;
      }
      next("route");
    };
    const terminal: RouterHandler = (_req, _res, next) => {
      next();
    };
    chain.callbacks = [guard, ...middleware, terminal];

    // An endpoint, so the pipeline binds `req.params` for the chain (a
    // verb-less layer's are never bound).
    this.#pendingEndpoint = true;
    this.setRoute({
      path,
      method: "GET",
      callbacks: chain.callbacks,
    });
    // A `ws()` route is not nameable: a following `setName()` keeps failing,
    // as after a merge.
    this.#lastRoute = null;
    // `setRoute` (its response-settings binding) may have re-created the
    // callbacks array; the splice on revival must hit the route's own.
    const routes = this.routes();
    chain.callbacks = routes[routes.length - 1].callbacks;
    this.#wsMiddlewareChains.set(path, chain);
  }

  addRoute(method: string, ...callbacks: RouterHandler[]): this;
  addRoute(method: string, path: string, ...callbacks: RouterHandler[]): this;
  addRoute(method: string, ...callbacks: RouterErrorMiddlewareHandler[]): this;
  addRoute(
    method: string,
    path: string,
    ...callbacks: RouterErrorMiddlewareHandler[]
  ): this;
  addRoute(method: string, ...callbacks: RouterCallback[]): this;
  addRoute(method: string, path: string, ...callbacks: RouterCallback[]): this;
  addRoute(
    method: string,
    path?: string | RouterCallback,
    ...callbacks: RouterCallback[]
  ) {
    if (!isString(path) && path) {
      callbacks.unshift(path);
    }

    // A verb route is a route handler — eligible for specificity ordering.
    this.#pendingEndpoint = true;
    return this.setRoute({
      path: isString(path) ? path : undefined,
      method: method.toUpperCase(),
      callbacks,
    });
  }

  /**
   * A verb's implementation: `path` is the route's path, or its first
   * callback when the call has no path.
   */
  #addVerbRoute(
    method: string,
    path: string | AnyRouteFunction,
    callbacks: AnyRouteFunction[],
  ): this {
    if (typeof path === "function") {
      callbacks.unshift(path);
    }
    this.#pendingEndpoint = true;
    return this.setRoute({
      path: isString(path) ? path : undefined,
      method: method.toUpperCase(),
      callbacks,
    });
  }

  /* --- BEGIN generated typed overloads: checkout --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  checkout<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  checkout<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  checkout<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  checkout<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  checkout<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  checkout<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  checkout<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  checkout<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  checkout<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  checkout<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  checkout<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: checkout --- */
  checkout(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  checkout(...callbacks: WithoutReturns<RouterHandler>[]): this;
  checkout(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  checkout(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  checkout(...callbacks: WithoutReturns<RouterCallback>[]): this;
  checkout(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  checkout(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("checkout", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: copy --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  copy<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  copy<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  copy<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  copy<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  copy<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  copy<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  copy<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  copy<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  copy<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  copy<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  copy<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: copy --- */
  copy(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  copy(...callbacks: WithoutReturns<RouterHandler>[]): this;
  copy(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  copy(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  copy(...callbacks: WithoutReturns<RouterCallback>[]): this;
  copy(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  copy(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("copy", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: delete --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  delete<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  delete<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  delete<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  delete<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  delete<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  delete<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  delete<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  delete<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  delete<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  delete<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  delete<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: delete --- */
  delete(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  delete(...callbacks: WithoutReturns<RouterHandler>[]): this;
  delete(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  delete(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  delete(...callbacks: WithoutReturns<RouterCallback>[]): this;
  delete(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  delete(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("delete", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: get --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  get<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  get<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  get<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  get<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  get<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  get<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  get<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  get<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  get<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  get<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  get<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: get --- */
  get(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  get(...callbacks: WithoutReturns<RouterHandler>[]): this;
  get(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  get(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  get(...callbacks: WithoutReturns<RouterCallback>[]): this;
  get(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  get(path: string | AnyRouteFunction, ...callbacks: AnyRouteFunction[]): this {
    return this.#addVerbRoute("get", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: head --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  head<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  head<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  head<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  head<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  head<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  head<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  head<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  head<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  head<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  head<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  head<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: head --- */
  head(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  head(...callbacks: WithoutReturns<RouterHandler>[]): this;
  head(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  head(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  head(...callbacks: WithoutReturns<RouterCallback>[]): this;
  head(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  head(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("head", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: lock --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  lock<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  lock<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  lock<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  lock<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  lock<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  lock<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  lock<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  lock<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  lock<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  lock<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  lock<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: lock --- */
  lock(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  lock(...callbacks: WithoutReturns<RouterHandler>[]): this;
  lock(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  lock(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  lock(...callbacks: WithoutReturns<RouterCallback>[]): this;
  lock(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  lock(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("lock", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: merge --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  merge<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  merge<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  merge<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  merge<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  merge<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  merge<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  merge<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  merge<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  merge<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  merge<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  merge<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: merge --- */
  merge(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  merge(...callbacks: WithoutReturns<RouterHandler>[]): this;
  merge(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  merge(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  merge(...callbacks: WithoutReturns<RouterCallback>[]): this;
  merge(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  merge(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("merge", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: mkactivity --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  mkactivity<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  mkactivity<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  mkactivity<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  mkactivity<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  mkactivity<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  mkactivity<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  mkactivity<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  mkactivity<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  mkactivity<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  mkactivity<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  mkactivity<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: mkactivity --- */
  mkactivity(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  mkactivity(...callbacks: WithoutReturns<RouterHandler>[]): this;
  mkactivity(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  mkactivity(
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  mkactivity(...callbacks: WithoutReturns<RouterCallback>[]): this;
  mkactivity(
    path: string,
    ...callbacks: WithoutReturns<RouterCallback>[]
  ): this;
  mkactivity(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("mkactivity", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: mkcol --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  mkcol<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  mkcol<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  mkcol<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  mkcol<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  mkcol<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  mkcol<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  mkcol<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  mkcol<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  mkcol<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  mkcol<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  mkcol<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: mkcol --- */
  mkcol(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  mkcol(...callbacks: WithoutReturns<RouterHandler>[]): this;
  mkcol(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  mkcol(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  mkcol(...callbacks: WithoutReturns<RouterCallback>[]): this;
  mkcol(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  mkcol(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("mkcol", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: move --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  move<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  move<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  move<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  move<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  move<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  move<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  move<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  move<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  move<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  move<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  move<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: move --- */
  move(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  move(...callbacks: WithoutReturns<RouterHandler>[]): this;
  move(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  move(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  move(...callbacks: WithoutReturns<RouterCallback>[]): this;
  move(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  move(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("move", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: notify --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  notify<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  notify<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  notify<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  notify<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  notify<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  notify<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  notify<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  notify<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  notify<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  notify<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  notify<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: notify --- */
  notify(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  notify(...callbacks: WithoutReturns<RouterHandler>[]): this;
  notify(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  notify(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  notify(...callbacks: WithoutReturns<RouterCallback>[]): this;
  notify(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  notify(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("notify", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: options --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  options<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  options<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  options<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  options<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  options<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  options<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  options<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  options<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  options<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  options<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  options<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: options --- */
  options(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  options(...callbacks: WithoutReturns<RouterHandler>[]): this;
  options(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  options(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  options(...callbacks: WithoutReturns<RouterCallback>[]): this;
  options(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  options(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("options", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: patch --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  patch<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  patch<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  patch<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  patch<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  patch<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  patch<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  patch<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  patch<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  patch<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  patch<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  patch<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: patch --- */
  patch(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  patch(...callbacks: WithoutReturns<RouterHandler>[]): this;
  patch(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  patch(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  patch(...callbacks: WithoutReturns<RouterCallback>[]): this;
  patch(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  patch(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("patch", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: post --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  post<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  post<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  post<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  post<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  post<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  post<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  post<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  post<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  post<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  post<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  post<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: post --- */
  post(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  post(...callbacks: WithoutReturns<RouterHandler>[]): this;
  post(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  post(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  post(...callbacks: WithoutReturns<RouterCallback>[]): this;
  post(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  post(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("post", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: propfind --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  propfind<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  propfind<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  propfind<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  propfind<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  propfind<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  propfind<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  propfind<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  propfind<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  propfind<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  propfind<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  propfind<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: propfind --- */
  propfind(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  propfind(...callbacks: WithoutReturns<RouterHandler>[]): this;
  propfind(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  propfind(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  propfind(...callbacks: WithoutReturns<RouterCallback>[]): this;
  propfind(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  propfind(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("propfind", path, callbacks);
  }

  /**
   * Registers a route for the WebDAV `PROPPATCH` method, so that the NestJS
   * adapter's delegated `proppatch` resolves to a real method.
   */
  /* --- BEGIN generated typed overloads: proppatch --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  proppatch<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  proppatch<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  proppatch<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  proppatch<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  proppatch<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  proppatch<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  proppatch<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  proppatch<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  proppatch<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  proppatch<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  proppatch<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: proppatch --- */
  proppatch(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  proppatch(...callbacks: WithoutReturns<RouterHandler>[]): this;
  proppatch(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  proppatch(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  proppatch(...callbacks: WithoutReturns<RouterCallback>[]): this;
  proppatch(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  proppatch(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("proppatch", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: purge --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  purge<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  purge<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  purge<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  purge<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  purge<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  purge<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  purge<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  purge<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  purge<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  purge<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  purge<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: purge --- */
  purge(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  purge(...callbacks: WithoutReturns<RouterHandler>[]): this;
  purge(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  purge(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  purge(...callbacks: WithoutReturns<RouterCallback>[]): this;
  purge(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  purge(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("purge", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: put --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  put<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  put<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  put<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  put<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  put<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  put<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  put<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  put<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  put<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  put<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  put<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: put --- */
  put(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  put(...callbacks: WithoutReturns<RouterHandler>[]): this;
  put(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  put(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  put(...callbacks: WithoutReturns<RouterCallback>[]): this;
  put(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  put(path: string | AnyRouteFunction, ...callbacks: AnyRouteFunction[]): this {
    return this.#addVerbRoute("put", path, callbacks);
  }

  /**
   * Registers a route for the HTTP `QUERY` method: a safe, idempotent request
   * that carries a body, like a `GET` whose query does not fit in the URL
   * (IETF httpbis, "The HTTP QUERY Method"). It behaves as every other verb
   * does: the body is parsed as for `POST`, and `req.query` still holds the
   * URL's query string. A `QUERY` route answers `QUERY` only, with no `HEAD`
   * or `GET` fallback either way.
   *
   * The name matches
   * Express 5's `app.query` and Nest's `REQUEST_METHOD_MAP`, so a Nest 11.2+
   * `@QueryMethod()` route reaches it through `instance.query`. `cors()`'s
   * default `methods` do not list `QUERY`: a cross-origin one needs them to.
   */
  /* --- BEGIN generated typed overloads: query --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  query<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  query<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  query<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  query<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  query<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  query<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  query<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  query<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  query<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  query<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  query<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: query --- */
  query(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  query(...callbacks: WithoutReturns<RouterHandler>[]): this;
  query(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  query(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  query(...callbacks: WithoutReturns<RouterCallback>[]): this;
  query(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  query(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("query", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: report --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  report<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  report<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  report<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  report<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  report<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  report<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  report<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  report<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  report<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  report<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  report<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: report --- */
  report(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  report(...callbacks: WithoutReturns<RouterHandler>[]): this;
  report(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  report(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  report(...callbacks: WithoutReturns<RouterCallback>[]): this;
  report(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  report(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("report", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: search --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  search<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  search<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  search<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  search<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  search<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  search<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  search<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  search<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  search<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  search<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  search<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: search --- */
  search(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  search(...callbacks: WithoutReturns<RouterHandler>[]): this;
  search(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  search(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  search(...callbacks: WithoutReturns<RouterCallback>[]): this;
  search(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  search(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("search", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: subscribe --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  subscribe<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  subscribe<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  subscribe<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  subscribe<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  subscribe<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  subscribe<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  subscribe<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  subscribe<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  subscribe<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  subscribe<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  subscribe<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: subscribe --- */
  subscribe(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  subscribe(...callbacks: WithoutReturns<RouterHandler>[]): this;
  subscribe(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  subscribe(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  subscribe(...callbacks: WithoutReturns<RouterCallback>[]): this;
  subscribe(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  subscribe(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("subscribe", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: trace --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  trace<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  trace<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  trace<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  trace<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  trace<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  trace<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  trace<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  trace<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  trace<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  trace<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  trace<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: trace --- */
  trace(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  trace(...callbacks: WithoutReturns<RouterHandler>[]): this;
  trace(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  trace(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  trace(...callbacks: WithoutReturns<RouterCallback>[]): this;
  trace(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  trace(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("trace", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: unlock --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  unlock<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  unlock<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  unlock<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  unlock<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  unlock<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  unlock<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  unlock<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  unlock<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  unlock<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  unlock<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  unlock<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: unlock --- */
  unlock(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  unlock(...callbacks: WithoutReturns<RouterHandler>[]): this;
  unlock(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  unlock(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  unlock(...callbacks: WithoutReturns<RouterCallback>[]): this;
  unlock(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  unlock(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("unlock", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: unsubscribe --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  unsubscribe<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  unsubscribe<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  unsubscribe<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  unsubscribe<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  unsubscribe<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  unsubscribe<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  unsubscribe<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  unsubscribe<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  unsubscribe<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  unsubscribe<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  unsubscribe<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: unsubscribe --- */
  unsubscribe(
    path: string,
    ...callbacks: WithoutReturns<RouterHandler>[]
  ): this;
  unsubscribe(...callbacks: WithoutReturns<RouterHandler>[]): this;
  unsubscribe(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  unsubscribe(
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  unsubscribe(...callbacks: WithoutReturns<RouterCallback>[]): this;
  unsubscribe(
    path: string,
    ...callbacks: WithoutReturns<RouterCallback>[]
  ): this;
  unsubscribe(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("unsubscribe", path, callbacks);
  }

  /* --- BEGIN generated typed overloads: view --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  view<TPath extends string>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  view<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: MountedHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  view<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  view<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  view<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  view<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  view<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  view<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  view<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  view<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  view<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : MountedHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: view --- */
  view(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  view(...callbacks: WithoutReturns<RouterHandler>[]): this;
  view(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  view(...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  view(...callbacks: WithoutReturns<RouterCallback>[]): this;
  view(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  view(
    path: string | AnyRouteFunction,
    ...callbacks: AnyRouteFunction[]
  ): this {
    return this.#addVerbRoute("view", path, callbacks);
  }

  any(
    methods: string | string[] | RouterCallback,
    ...callbacks: RouterCallback[]
  ): this;
  any(
    methods: string | string[] | RouterCallback,
    path: string | RouterCallback,
    ...callbacks: RouterCallback[]
  ): this;
  any(...callbacks: RouterCallback[]): this;
  any(
    methods?: string | string[] | RouterCallback,
    path?: string | RouterCallback,
    ...callbacks: RouterCallback[]
  ) {
    let pathHandler: RouterCallback | undefined;
    if (!isString(path) && path) {
      pathHandler = path;
    }

    let validatedMethods: string | string[] | undefined;
    if (
      isString(methods) ||
      (isArray(methods) && methods.every((method) => isString(method)))
    ) {
      validatedMethods = methods;

      if (pathHandler) {
        callbacks.unshift(pathHandler);
      }
    } else if (typeof methods === "function") {
      if (pathHandler) {
        callbacks.unshift(methods, pathHandler);
      } else {
        callbacks.unshift(methods);
      }
    } else {
      // What the route would refuse it with, as its first callback.
      throw new TypeError(
        `${!pathHandler && path ? "route" : "middleware"} callback accepts only function as an argument`,
      );
    }

    // `any` registers a route handler for the given verbs.
    this.#pendingEndpoint = true;
    return this.setRoute({
      method: validatedMethods,
      path: pathHandler || !isString(path) ? undefined : path,
      callbacks,
    });
  }

  /* --- BEGIN generated typed overloads: all --- */
  // Generated by scripts/generate-verb-overloads.ts — do not edit by hand.
  all<TPath extends string>(
    path: TPath,
    handler: AllHandler<TMountPath, TMountShape, TPath, EmptyShape, THost>,
  ): this;
  all<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    handler: AllHandler<TMountPath, TMountShape, TPath, TShape, THost>,
  ): this;
  all<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? AllHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : AllHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  all<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? AllHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : AllHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  all<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? AllHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : AllHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  all<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? AllHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : AllHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  all<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? AllHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : AllHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  all<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? AllHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : AllHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  all<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? AllHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : AllHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  all<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? AllHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : AllHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  all<
    TPath extends string,
    TShape = NoValidator,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    handler1: RouterHandler,
    handler2: RouterHandler,
    handler3: RouterHandler,
    handler4: RouterHandler,
    handler5: RouterHandler,
    handler6: RouterHandler,
    handler7: RouterHandler,
    handler8: RouterHandler,
    validator: ValidatorMiddleware<TShape>,
    handler: [TShape] extends [never]
      ? AllHandler<TMountPath, TMountShape, TPath, TShape, THost> &
          ReturnsChecked<EmptyShape, TReturns, TTable>
      : [TShape] extends [NoValidator]
        ? RouterHandler & ReturnsChecked<EmptyShape, TReturns, TTable>
        : AllHandler<TMountPath, TMountShape, TPath, TShape, THost> &
            ReturnsChecked<TShape, TReturns, TTable>,
  ): this;
  /* --- END generated typed overloads: all --- */
  all(path: string, ...callbacks: WithoutReturns<RouterHandler>[]): this;
  all(...handlers: WithoutReturns<RouterHandler>[]): this;
  all(
    path: string,
    ...callbacks: WithoutReturns<RouterErrorMiddlewareHandler>[]
  ): this;
  all(...handlers: WithoutReturns<RouterErrorMiddlewareHandler>[]): this;
  all(...handlers: WithoutReturns<RouterCallback>[]): this;
  all(path: string, ...callbacks: WithoutReturns<RouterCallback>[]): this;
  all(
    path: string | AnyRouteFunction,
    ...routeCallbacks: AnyRouteFunction[]
  ): this {
    const callbacks = routeCallbacks;
    if (typeof path === "function") {
      callbacks.unshift(path);
    }

    // `all` is a method-agnostic route handler — it is specificity-sortable
    // alongside the verb routes, unlike `use` middleware.
    this.#pendingEndpoint = true;
    return this.setRoute({
      path: isString(path) ? path : undefined,
      callbacks,
    });
  }

  add(method: string, ...callbacks: RouterHandler[]): this;
  add(method: string, path: string, ...callbacks: RouterHandler[]): this;
  add(method: string, ...callbacks: RouterCallback[]): this;
  add(method: string, path: string, ...callbacks: RouterCallback[]): this;
  add(
    method: string,
    path?: string | RouterCallback,
    ...callbacks: RouterCallback[]
  ) {
    if (isString(path) || isFunction(path)) {
      if (isString(path)) {
        return this.addRoute(method, path, ...callbacks);
      }

      callbacks.unshift(path);
    }

    return this.addRoute(method, ...callbacks);
  }

  // Adjust use to behave like Express 5 `use` — it accepts middleware
  // functions and/or mounted sub-routers, with an optional leading path.
  /* --- typed mount overloads (hand-written; `use` is excluded from the
     generator because it mounts on a path *prefix*) --- */

  /**
   * Mounts a sub-router at `path`, requiring the sub-router to have been
   * declared with the same mount path.
   *
   * `new BunRouter<"/users/:id">()` lets routes registered on the sub-router
   * see `params.id`; this signature is what keeps that declaration honest — a
   * sub-router declaring a different path is not assignable here, so the two
   * cannot drift apart.
   */
  use<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    // `NoInfer` on the path matters: without it `TPath` also infers from the
    // router, and TypeScript reconciles the two candidates by widening to
    // their union — which both arguments then satisfy, so a mismatched mount
    // slips through.
    //
    // `TShape` is inferred from the router and then required to be empty. Any
    // object is assignable to `EmptyShape`, so asking for that directly would
    // let a sub-router expecting validated `query` mount without the validator
    // that produces it; resolving to `never` rejects it instead.
    router: BunRouter<NoInfer<TPath>, TShape> &
      (keyof TShape extends never ? unknown : never),
  ): this;

  /**
   * Mounts a sub-router behind a validator. The validated `query` and `body`
   * reach the sub-router's handlers, so its declared mount shape must match.
   *
   * Validated `params` are deliberately *not* part of that contract: the
   * pipeline rebinds `req.params` on entering each matched route, so a
   * mount-level params replacement is overwritten before a sub-router handler
   * runs. See {@link MergeShape}.
   */
  use<TPath extends string, TShape = EmptyShape>(
    path: TPath,
    validator: ValidatorMiddleware<TShape>,
    // Only `query` and `body` reach the sub-router, so only those have to
    // agree. Requiring `params` to match too would force a sub-router to
    // declare a shape it can never actually observe.
    router: BunRouter<NoInfer<TPath>, NoInfer<Omit<TShape, "params">>>,
  ): this;

  use(...handlers: (RouterHandler | UnmountedRouter)[]): this;
  use(path: string, ...handlers: (RouterHandler | UnmountedRouter)[]): this;
  use(...handlers: RouterErrorMiddlewareHandler[]): this;
  use(path: string, ...handlers: RouterErrorMiddlewareHandler[]): this;
  use(...handlers: (RouterCallback | UnmountedRouter)[]): this;
  use(path: string, ...handlers: (RouterCallback | UnmountedRouter)[]): this;
  use(
    pathOrHandler?: string | RouterCallback | UnmountedRouter,
    ...rest: (RouterCallback | UnmountedRouter)[]
  ): this {
    let path: string | undefined;
    const items: (RouterCallback | UnmountedRouter)[] = [];

    if (isString(pathOrHandler)) {
      path = pathOrHandler;
    } else if (pathOrHandler !== undefined) {
      items.push(pathOrHandler);
    }
    items.push(...rest);

    // Buffer consecutive middleware functions into a single route so their
    // registration order relative to any mounted sub-routers is preserved.
    let pending: RouterCallback[] = [];
    const flushPending = () => {
      if (!pending.length) {
        return;
      }
      // Express `use(path, ...)` is a path *prefix* match, not an exact match.
      // Registering with `group` compiles a prefix regex; a bare `use(...)`
      // matches every path.
      this.setRoute(
        path ? { group: path, callbacks: pending } : { callbacks: pending },
      );
      pending = [];
    };

    for (const item of items) {
      if (isRouteSource(item)) {
        // A mounted sub-router (Express 5 `use(router)` / `use(path, router)`).
        flushPending();
        this.mountRouter(item, path);
      } else {
        pending.push(item);
      }
    }
    flushPending();

    return this;
  }

  /**
   * Flattens a sub-router's routes into this router — Express 5
   * `use(router)` / `use(path, router)`. Every flattened route is tagged with
   * a fresh group id so `next('router')` can later skip the whole mount as a
   * unit and hand off to the next matching router.
   */
  private mountRouter(router: RouteSource, path?: string) {
    const groupId = this.#nextRouterGroupId++;
    const previous = this.#activeRouterGroupId;
    this.#activeRouterGroupId = groupId;
    try {
      this.mergeRoute(
        path ? { group: path, callbacks: router } : { callbacks: router },
      );
    } finally {
      this.#activeRouterGroupId = previous;
    }
  }

  /**
   * Registers **method-scoped middleware** — like {@link use}, but it runs
   * only for a given HTTP method. The route keeps the middleware semantics of
   * `use` (it is **not** an endpoint: `isEndpoint` stays `false`, so it keeps
   * registration order and is never specificity-sorted, exactly like `use`).
   *
   * A falsy method or `"ALL"` makes it method-agnostic, identical to `use`.
   * With a path it is a prefix match, like `use(path, ...)`.
   */
  useMethod(method: string, ...callbacks: RouterHandler[]): this;
  useMethod(method: string, path: string, ...callbacks: RouterHandler[]): this;
  useMethod(method: string, ...callbacks: RouterErrorMiddlewareHandler[]): this;
  useMethod(
    method: string,
    path: string,
    ...callbacks: RouterErrorMiddlewareHandler[]
  ): this;
  useMethod(method: string, ...callbacks: RouterCallback[]): this;
  useMethod(method: string, path: string, ...callbacks: RouterCallback[]): this;
  useMethod(
    method: string,
    path?: string | RouterCallback,
    ...callbacks: RouterCallback[]
  ): this {
    if (!isString(path) && path) {
      callbacks.unshift(path);
      path = undefined;
    }

    const normalized = isString(method) ? method.trim().toUpperCase() : "";
    // `setRoute` leaves `#pendingEndpoint` false, so the route is middleware
    // (not a route handler) — it is excluded from specificity ordering.
    this.setRoute({
      method: normalized && normalized !== "ALL" ? normalized : undefined,
      // `group` is a prefix match, mirroring `use(path, ...)`.
      group: isString(path) ? path : undefined,
      callbacks,
    });

    return this;
  }

  /**
   * Registers routes under a path prefix, in one of three forms:
   *
   * - `group(path, router)` — flattens `router`'s routes in, each prefixed.
   * - `group(path, (router) => { ... })` — `@routejs/router`'s callback form:
   *   the callback fills a fresh `BunRouter`, whose routes are then flattened in
   *   the same way. Its route handlers bind `req.params` like any other route.
   * - `group(path, ...callbacks)` — prefix middleware, like `use(path, ...)`.
   *
   * The callback and middleware forms are told apart by arity, since both are
   * functions: a **single** function declaring at most one parameter is the
   * callback form (every function is, to `@routejs/router`); several functions,
   * or one declaring `(req, res)` or more, are middleware. A one-parameter
   * `(req) => ...` handler is therefore read as the callback form — register it
   * with `use(path, handler)` instead.
   *
   * A **lone inline** middleware arrow needs `satisfies RouterHandler` to be
   * typed: TypeScript tries the `(router) => …` overload first, and once that
   * fails on arity it cannot contextually type the arrow's parameters again.
   * Several callbacks, or a declared handler, need nothing.
   *
   * In the callback form the router is typed as mounted at this router's mount
   * path plus `path`, so its routes see the group's params:
   * `group("/users/:id", (r) => r.get("/posts", (req) => req.params.id))`. A
   * callback declared ahead with a plain `(router: BunRouter) => …` still
   * matches, through the untyped overload after it. Inside a `domain()`
   * callback the host carries over, since a group adds no host of its own.
   */
  group(path: string, router: UnmountedRouter): this;
  group<TPath extends string>(
    path: TPath,
    callback: (
      router: BunRouter<`${TMountPath}${TPath}`, TMountShape, THost>,
    ) => void,
  ): this;
  group(path: string, callback: (router: BunRouter) => void): this;
  // `RouterHandler` ahead of the `RouterCallback` union, as for the verbs: a
  // union of arities gives an inline arrow no signature to be typed against.
  // (Named `handlers`, so the verb-overload generator does not take `group`
  // for a verb.)
  group(path: string, ...handlers: RouterHandler[]): this;
  group(path: string, ...callbacks: RouterErrorMiddlewareHandler[]): this;
  group(path: string, ...callbacks: RouterCallback[]): this;
  group(
    path: string,
    ...callbacks: RouterCallback[] | [UnmountedRouter] | [GroupCallback]
  ) {
    const source = this.resolveGroupCallbacks(callbacks);
    return this.mergeRoute({ group: path, callbacks: source });
  }

  /**
   * Registers routes for a host pattern (`"api.example.com"`,
   * `":tenant.example.com"`, `"*.example.com"`), in the same three forms as
   * {@link group}: a router, a `(router) => { ... }` callback, or host-scoped
   * middleware `(...callbacks)`, told apart the same way.
   *
   * Params captured by the host pattern are merged into `req.params` (a path
   * param of the same name wins); `req.subdomains` stays the request's own
   * subdomain list.
   *
   * The callback's router is typed with this router's own mount, since a host
   * adds no path, and with the host pattern, so its handlers see the host's
   * captures next to the path's:
   * `domain(":tenant.example.com", (r) => r.get("/users/:id", (req) => req.params))`
   * gives `{ tenant: string; id: string }`. A `domain()` nested inside another
   * keeps the outer host, as the runtime does — the outer host is applied last
   * when the routes are flattened in.
   */
  domain(host: string, router: UnmountedRouter): this;
  domain<THostPattern extends string>(
    host: THostPattern,
    callback: (
      router: BunRouter<
        TMountPath,
        TMountShape,
        THost extends "" ? THostPattern : THost
      >,
    ) => void,
  ): this;
  domain(host: string, callback: (router: BunRouter) => void): this;
  domain(host: string, ...callbacks: RouterHandler[]): this;
  domain(host: string, ...callbacks: RouterErrorMiddlewareHandler[]): this;
  domain(host: string, ...callbacks: RouterCallback[]): this;
  domain(
    host: string,
    ...callbacks: RouterCallback[] | [UnmountedRouter] | [GroupCallback]
  ) {
    const source = this.resolveGroupCallbacks(callbacks);
    return this.mergeRoute({ host, callbacks: source });
  }

  /**
   * Resolves `group()`/`domain()` arguments to what {@link mergeRoute} takes:
   * a router as-is, the callback form run against a fresh `BunRouter`, or the
   * middleware list unchanged. See {@link group} for how the forms are told
   * apart.
   */
  private resolveGroupCallbacks(
    callbacks: RouterCallback[] | [UnmountedRouter] | [GroupCallback],
  ): MergeItem[] | RouteSource {
    const [first] = callbacks;
    if (isRouteSource(first)) {
      return first;
    }

    if (callbacks.length === 1 && isGroupCallback(first)) {
      // A `BunRouter`, not a plain routejs `Router`, so the routes it collects
      // are tagged as route handlers and bind their params. Its declared mount
      // is a compile-time view; at runtime every router is the same class.
      const router = new BunRouter();
      first(router);
      return router;
    }

    return callbacks;
  }

  /**
   * Names the route the previous verb, `all`, `any` or `add` call registered,
   * as `@routejs/router` does: `router.get("/users/:id", h).setName("user")`.
   * A named route can be looked up with {@link getRouteByName}, and built into
   * a path with `route(name, params)`.
   *
   * @throws TypeError when the previous registration was not a route handler
   *   (`use`, `group`, `domain`, a mount) — middleware cannot be named.
   * @throws Error when another route already has the name, including one a
   *   mounted router brought: a router with named routes is mounted once.
   */
  setName(name: string): this {
    const route = this.#lastRoute;
    if (!route) {
      throw new TypeError("setName can not set name for middleware");
    }

    if (
      name &&
      this.routes().some(
        (existing) => existing !== route && existing.name === name,
      )
    ) {
      throw new Error(`Route with name "${name}" already exists.`);
    }

    route.setName(name);
    return this;
  }

  /**
   * Documents the route registered by the immediately preceding verb, `all`,
   * `any` or `add` call — the shape of {@link setName}:
   * `router.get("/users/:id", h).describe({ summary: "Read one user" })`.
   * What a route can declare is {@link RouteDoc}; `generateOpenApi()`
   * (`@bunnery/common/lib/docs`) reads it.
   *
   * Mirrors {@link setName}: it reads the same `#lastRoute`, so it must follow
   * a verb/`all` registration directly. The doc is stored against the route's
   * **terminal callback**, which survives `use(subRouter)` flattening, so a
   * sub-router's routes keep their docs when mounted (both mounts of a
   * double-mounted sub-router share one doc).
   *
   * Calling it twice for one route merges, last write winning per key.
   *
   * Hand-written beside `setName`, deliberately outside the generated verb
   * overloads: it changes no argument position and no handler type.
   *
   * @throws TypeError when the previous registration was not a route handler
   *   (`use`, `group`, `domain`, a mount) — middleware cannot be documented.
   */
  describe(doc: RouteDoc): this {
    const route = this.#lastRoute;
    if (!route) {
      throw new TypeError("describe can not describe middleware");
    }
    if (typeof doc !== "object" || doc === null || isArray(doc)) {
      throw new TypeError("describe(): expected a RouteDoc object");
    }
    const terminal = route.callbacks.at(-1);
    if (
      typeof terminal !== "function" &&
      (typeof terminal !== "object" || terminal === null)
    ) {
      throw new TypeError(
        "describe(): the route has no terminal callback to document",
      );
    }
    attachRouteDoc(terminal, doc);
    // The documents changed even though the table did not.
    this.#routesVersion++;
    return this;
  }

  /** The routes, in registration order (a sub-router's flattened in). */
  routes(): Route[] {
    return this.#routes;
  }

  /**
   * The path of the route named `name`, built from `params`: a missing
   * optional param leaves its segment out, a missing required one throws a
   * `TypeError`. A name belongs to one route: a second route given a name
   * already taken, by {@link setName}, a route option or a mounted router's
   * routes, throws when it is registered.
   *
   * @throws TypeError when no route has that name.
   */
  route(name: string, params: object = []): string | null {
    let named: Route | null = null;
    for (const route of this.#routes) {
      if (route.name === name) {
        named = route;
      }
    }
    if (named === null) {
      // The message `@routejs/router` threw, unchanged.
      throw new TypeError(
        "Cannot read properties of null (reading 'compilePathRegexpToPath')",
      );
    }
    return named.compilePathRegexpToPath!(params);
  }

  /**
   * A `(request, response)` function that runs them through {@link handle},
   * reading the host, method and URL off the request (`headers.host`,
   * `method`, `url`, or uWebSockets.js's getters). Its promise is dropped;
   * the adapters serve through {@link serveRequest} instead.
   */
  handler(): (request: HandlerRequest, response: BunResponse) => void {
    return (request, response) => {
      let requestHost = request.headers?.host ?? null;
      let requestMethod = request.method;
      let requestUrl = request.url;
      if (!requestHost && typeof request.getHeader === "function") {
        requestHost = request.getHeader("host");
      }
      if (!requestMethod && typeof request.getMethod === "function") {
        requestMethod = request.getMethod();
      }
      if (!requestUrl && typeof request.getUrl === "function") {
        requestUrl = request.getUrl();
      }
      void this.handle({
        // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- routejs's handler() for a server that is not Bun's, kept as routejs had it
        requestHost: requestHost as string,
        // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- routejs's handler() for a server that is not Bun's, kept as routejs had it
        requestMethod: requestMethod as string,
        // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- routejs's handler() for a server that is not Bun's, kept as routejs had it
        requestUrl: requestUrl as string,
        // eslint-disable-next-line @typescript-eslint/consistent-type-assertions, no-restricted-syntax -- routejs's handler() for a server that is not Bun's, kept as routejs had it
        request: request as unknown as BunRequest,
        response,
      });
    };
  }

  getRouteByName(name: string): Route | undefined {
    return name
      ? this.routes().find((route) => route?.name === name)
      : undefined;
  }

  /**
   * The path part of a request target: everything before the first `?` or
   * `#`. A fragment ends the path as a query does — Express routes on
   * `parseurl(req).pathname`, which excludes both — so a `req.url` carrying
   * one still matches on its path alone.
   */
  protected getRequestPathFromRequestURL(requestUrl: string) {
    const queryStart = requestUrl.indexOf("?");
    const hashStart = requestUrl.indexOf("#");
    const pathEnd =
      queryStart === -1
        ? hashStart
        : hashStart === -1
          ? queryStart
          : Math.min(queryStart, hashStart);

    return pathEnd === -1 ? requestUrl : requestUrl.slice(0, pathEnd);
  }

  /**
   * A readable form of the signature the matched-pipeline cache is keyed on:
   * host, path (query and fragment dropped) and method. The cache itself uses
   * a shorter key carrying the same parts (the host only when some route is
   * host-scoped).
   */
  getCacheKey(options: RouteMatchMethodOptionType) {
    const requestPath = this.getRequestPathFromRequestURL(options.requestUrl);
    return `host:${options.requestHost || "none"}:path:${requestPath}:method:${options.requestMethod}`;
  }

  /**
   * Runs a request through the router and resolves the `Response`, without
   * binding a socket.
   *
   * The same contract as `Bun.serve`'s `fetch` — a `Request` in, a `Response`
   * out — so a test exercises the real pipeline (matching, middleware order,
   * error handling, `next('route')`) rather than a parallel code path. No port
   * is opened, so nothing to clean up and no chance of a port collision.
   *
   * `BunHttpAdapter` overrides this to route through its full request handler,
   * so its not-found and error handlers apply too.
   *
   * The body is parsed (`parseBody: true`). One that could not be — declared
   * JSON that does not parse, or a `Content-Encoding` that cannot be decoded
   * — is still routed, with `req.body` unset and the refusal on
   * `req.bodyDecodingError`, as on a `BunWebSocket`'s dedicated server
   * serving this router: a bare router leaves the decision to its routes, so
   * one can authorize the caller before saying anything about the body
   * (@bunnery/jobs' management API answers `400 INVALID_JSON` only then). The
   * adapters instead refuse it before routing, as Express's global `json()`
   * parser does, except for a route that opted in (`acceptUndecodableBody`,
   * see {@link routesUndecodableBody}). Responses render through
   * {@link views}.
   *
   * The caller leaving is a disconnect, as served (see
   * {@link openSocketFree}): an abort of the request's signal rejects this
   * with its reason, and so does the read in progress on a streamed body;
   * cancelling a streamed body aborts `req.signal`, so `res`, `req` and
   * `req.socket` emit `close`. A signal passed in a `RequestInit` that is
   * aborted already rejects at once, without routing; a `Request`'s own is
   * read only once the pipeline waits on a layer (see
   * {@link SocketFreeExchange.race}).
   *
   * There is no socket, so the request has no peer (`req.ip` is `""`) unless
   * the init names one: `{ remoteAddress: "203.0.113.5" }` reports it as the
   * socket peer, so `req.ip`, `trustProxy` and anything keyed by the client
   * address can be tested without a server.
   *
   * @example
   * ```ts
   * await router.fetch("/users/42");                       // GET
   * await router.fetch({ url: "/users", method: "POST", body });
   * await router.fetch(new Request("http://localhost/x")); // full control
   * ```
   *
   * @param input A `Request`, a path/URL (implying `GET`), or a `RequestInit`
   *   carrying a `url`.
   * @param init  Extra `RequestInit` applied when `input` is a path or URL;
   *   its {@link FetchInit.remoteAddress} applies to any input.
   */
  fetch(input: FetchInput, init?: FetchInit): Promise<Response> {
    const host = this.localOptions?.host;
    const exchange = openSocketFree(
      input,
      init,
      // A host *pattern* is not an origin; only a literal hostname is.
      host && LITERAL_HOST_RE.test(host) ? `http://${host}` : undefined,
    );
    return exchange.preflight() ?? this.#fetchExchange(exchange);
  }

  /**
   * {@link fetch}'s routing of the exchange's request. Each step that waits
   * is raced against the caller's signal; a step that does not is not
   * awaited, so a request routed synchronously never reads that signal.
   */
  async #fetchExchange(exchange: SocketFreeExchange): Promise<Response> {
    const created = BunRequestClass.init(
      exchange.request,
      exchange.serverFor(FETCH_STUB_SERVER),
      {
        parseBody: true,
        parseCookies: true,
        parseQuery: true,
        ...this.proxyTrustRequestOptions(),
      },
    );
    const request =
      created instanceof BunRequestClass
        ? created
        : await exchange.race(created, ignoreLate);
    const response = new BunResponseClass(request, { views: this.views });

    const pipelineOptions: PipelineOptions = {
      requestHost: request.host,
      requestMethod: request.method,
      requestUrl: request.originalUrl,
      request,
      response,
    };
    const onLateError = (error: Thrown) => {
      this.logger.error("Error after a streamed response started", {
        error: readError(error),
      });
    };
    // An overridden `handle` is run through the override.
    const serving: PipelineServeOutcome | Promise<PipelineServeOutcome> =
      this.handle === BunRouter.prototype.handle
        ? this.serveRequest<PipelineServeOutcome>(pipelineOptions, {
            respond: (_options, routeUsed) => ({ routeUsed }),
            stream: (_options, stream) => ({ stream }),
            error: (_options, error) => error,
            lateError: (_options, error) => onLateError(error),
          })
        : awaitPipelineOrStream(
            this.handle(pipelineOptions),
            response,
            onLateError,
          );
    const routed =
      serving instanceof Promise
        ? await exchange.race(serving, (late) => {
            if (late.stream !== undefined) {
              exchange.discard(late.stream);
            }
          })
        : serving;
    if (routed.stream !== undefined) {
      return exchange.deliver(toFetchResponse(routed.stream, request.method));
    }
    const handled = routed.routeUsed;

    if (handled) {
      return exchange.deliver(
        toFetchResponse(
          response.settledResponse ?? (await response.getNativeResponse(0)),
          request.method,
        ),
      );
    }
    if (response.settledResponse) {
      return exchange.deliver(
        toFetchResponse(response.settledResponse, request.method),
      );
    }

    // Nothing matched, exactly as the adapter reports when no route claims a
    // request and no not-found handler is registered.
    return exchange.deliver(
      new Response(null, { status: 404, statusText: "Not Found" }),
    );
  }

  clearRouteCache() {
    this.routeCacheLayers?.clear();
    this.#staticMatches = undefined;
    this.#routeTree.invalidate();

    return this;
  }

  /**
   * Matches one route against a request, as `Route.match` does.
   *
   * Semantics are the same — same host/method/path rules, same
   * `decodeURIComponent`'d params and subdomains, `false` for no match — with
   * no memo: `@routejs/router` memoized every `RegExp.exec` in a 250-entry LRU
   * per route, which cost far more than the regex it cached (1793ns per call
   * once the path set exceeded its capacity, against 70ns to run the regex).
   *
   * The checks run cheapest-first (method, then path, then host) rather than in
   * routejs's order; every rejection path returns the same `false`, so the
   * reordering is observationally identical while skipping work sooner.
   *
   * Three deliberate departures from routejs, all following Express 5: a
   * captured value that is not valid percent-encoding throws
   * {@link ParamDecodeFailure} (routejs throws a bare `URIError` out of the
   * whole request), host-pattern captures are merged into `params`, and a
   * wildcard capture is a `string[]`, split on `/` and decoded per segment.
   */
  private matchRoute(
    route: Route,
    /** Holds the host, read only for a route with a host pattern. */
    hostSource: { readonly requestHost: string },
    /** The request method, upper case. */
    method: string,
    requestPath: string,
    /** The path regex's captures, when already known (the route tree's). */
    knownPathMatch?: readonly (string | undefined)[],
    /**
     * Whether the match is cached and shared by later requests: its params
     * are then frozen, and each request binds a copy. A match made for one
     * request alone (the cache off) is bound as it is.
     */
    shared = true,
  ): matchedRoute | false {
    const pathRegexp = route.pathRegexp;
    if (pathRegexp === null || pathRegexp === undefined) {
      return false;
    }

    // 1. Method — a string compare, so it rejects non-matching routes first.
    //    As in Express, a route without a HEAD handler of its own answers HEAD
    //    with its GET one (the server then drops the body).
    const routeMethod = route.method;
    if (routeMethod) {
      // Route types `method` as a string, though a route given several holds an array (left for the HTTP core's pass).
      if (Array.isArray(routeMethod)) {
        if (
          !routeMethod.includes(method) &&
          !(method === "HEAD" && routeMethod.includes("GET"))
        ) {
          return false;
        }
      } else if (
        method !== routeMethod &&
        !(method === "HEAD" && routeMethod === "GET")
      ) {
        return false;
      }
    }

    // 2. Path.
    const pathMatch = knownPathMatch ?? pathRegexp.exec(requestPath);
    if (pathMatch === null) {
      return false;
    }

    // 3. Host — only routes that declare one pay for this.
    // Made only when the match captures something: most do not, and share
    // the frozen empties instead (NO_PARAMS, NO_SUBDOMAINS).
    let subdomains: Record<string, string> | undefined;
    let params: ParamsDictionary | undefined;
    const hostRegexp = route.hostRegexp;
    if (hostRegexp) {
      const hostMatch = hostRegexp.exec(hostSource.requestHost);
      if (hostMatch === null) {
        return false;
      }

      const subdomainNames = route.subdomains;
      if (hostMatch.length > 1 && subdomainNames && subdomainNames.length > 0) {
        subdomains = {};
        for (let i = 1; i < hostMatch.length; i++) {
          const name = subdomainNames[i - 1];
          const value = hostMatch[i];
          if (name !== undefined && value !== undefined) {
            const decoded = decodeParam(value);
            subdomains[name] = decoded;
            // Host params reach handlers through `req.params`; the path's
            // params are assigned below and win on a shared name.
            (params ??= {})[name] = decoded;
          }
        }
      }
    }

    const paramNames = route.params;
    const kinds = route.paramKinds;
    if (
      params === undefined &&
      pathMatch.length === 2 &&
      paramNames !== undefined &&
      paramNames.length === 1 &&
      pathMatch[1] !== undefined &&
      (kinds === undefined || kinds[0] === CAPTURE_PARAM)
    ) {
      // The common case, one plain param: a literal of one key, which the
      // compiler gives one shape (a write by name per key does not).
      params = { [paramNames[0]]: decodeParam(pathMatch[1]) };
    } else if (pathMatch.length > 1 && paramNames && paramNames.length > 0) {
      // A wildcard capture is split on `/` and decoded per segment, as
      // Express 5 publishes it (`string[]`); a route without one skips this.
      let wildcards: string[] | undefined;
      for (let i = 1; i < pathMatch.length; i++) {
        const name = paramNames[i - 1];
        const value = pathMatch[i];
        if (name === undefined || value === undefined) {
          continue;
        }
        const kind = kinds === undefined ? CAPTURE_PARAM : kinds[i - 1];
        if (kind === CAPTURE_PARAM) {
          (params ??= {})[name] = decodeParam(value);
        } else if (kind !== CAPTURE_OPTIONAL_WILDCARD || value !== "") {
          const key = String(name);
          (params ??= {})[key] = decodeWildcard(value, shared);
          (wildcards ??= []).push(key);
        }
      }
      if (shared && wildcards !== undefined && params !== undefined) {
        markWildcards(params, wildcards);
      }
    }

    // Mirrors routejs: the returned descriptor carries the *route's* own host,
    // method and path, not the request's.
    return {
      host: route.host,
      method: route.method,
      path: route.path,
      callbacks: route.callbacks,
      // Frozen: a match is cached and shared by every request with the same
      // signature. A request gets its own copy of `params` (`copyParams`), so
      // nothing should write here; if something ever does, it throws rather
      // than reaching another request.
      params:
        params === undefined
          ? NO_PARAMS
          : shared
            ? Object.freeze(params)
            : params,
      subdomains:
        subdomains === undefined ? NO_SUBDOMAINS : Object.freeze(subdomains),
    };
  }

  /**
   * BunRouter's built-in specificity ranking — the comparators used when the
   * `routeSpecificity` option is `true`. Orders matched route handlers most
   * specific first; middleware ordering is untouched.
   */
  private routeSpecificityIteratees(options: RouteMatchMethodOptionType): {
    iteratees: ((entry: RouteSpecificityEntry) => number)[];
    orders: ("asc" | "desc")[];
  } {
    return {
      iteratees: [
        // Exact host match beats a non-match (lower is better).
        ({ matched }) =>
          isString(matched.host) &&
          String(matched.host).toLowerCase() ===
            String(options.requestHost).toLowerCase()
            ? 0
            : 1,
        // A more specific (longer) declared host wins.
        ({ route }) => String(route.host || "").length,
        // Exact method match beats a wildcard (lower is better).
        ({ matched }) =>
          String(matched.method).toLowerCase() ===
          String(options.requestMethod).toLowerCase()
            ? 0
            : 1,
        // Fewer path params means a more specific (more static) path.
        ({ route }) => route.paramCount ?? (route.params || []).length,
        // More named params wins over numeric/anonymous ones.
        ({ matched }) =>
          keys(matched.params || {}).filter((key) => !isNumeric(key)).length,
        // More regexp-constrained params wins.
        ({ matched }) => {
          let path = String(matched.path || "");
          if (!path.startsWith("/")) {
            path = `/${path}`;
          }
          return path.split("/:").filter((part) => {
            const open = String(part).indexOf("(", 0);
            const close = lastIndexOf(String(part), ")");
            return open > -1 && close > open;
          }).length;
        },
      ],
      orders: ["asc", "desc", "asc", "asc", "desc", "desc"],
    };
  }

  /**
   * Whether a request whose body could not be decoded (it carries
   * `req.bodyDecodingError`) is routed, or refused before routing as
   * Express's global `json()` parser refuses it. The adapters ask this, and
   * only for such a request; {@link fetch} routes every request regardless.
   *
   * The route that would handle the request decides, by its
   * `acceptUndecodableBody` setting (the route's own
   * {@link acceptUndecodableBody} marker, else the innermost router that set
   * the option, else refused):
   *
   * 1. the first route handler (a verb or `all` route) the request matches,
   *    in the order the pipeline would run them;
   * 2. with none, the middleware of the most deeply mounted router the
   *    request reaches (the first such layer at that depth) — a mounted
   *    router's own not-found middleware, say. Error handlers do not count;
   * 3. with nothing matched, this router's own option.
   *
   * Middleware ahead of an opted-in route still runs, with `req.body` unset.
   * Matching shares the pipeline's cache, so the request is matched once.
   * Answers `false` at once while nothing on this router opted in.
   *
   * @param req The request, built (`BunRequest.init`) but not yet routed.
   */
  routesUndecodableBody(req: BunRequest): boolean {
    if (!this.#anyUndecodableBodyOptIn) {
      return false;
    }
    const routes = this.routes();
    let deepest: RouteWithGroup | undefined;
    const layers = this.getMatchedLayers({
      requestHost: req.host,
      requestMethod: req.method,
      requestUrl: req.originalUrl,
      requestPath: req.path,
    });
    for (const layer of layers) {
      if (layer.isErrorHandler) {
        continue;
      }
      const route = routes[layer.routeIndex];
      if (layer.isRouteHandler) {
        return route.acceptUndecodableBody === true;
      }
      if (
        deepest === undefined ||
        (route.mountDepth ?? 0) > (deepest.mountDepth ?? 0)
      ) {
        deepest = route;
      }
    }
    return deepest === undefined
      ? this.localOptions?.acceptUndecodableBody === true
      : deepest.acceptUndecodableBody === true;
  }

  /**
   * Resolves the ordered list of pipeline layers (every callback of every
   * matched route) for a request. Middleware keeps registration order
   * (Express semantics); competing route handlers (verb methods + `all`) are
   * reordered only when the `routeSpecificity` option is enabled.
   *
   * The result is cached per request signature: a cache hit returns the exact
   * cached array with zero allocation. The returned array and its layers must
   * be treated as read-only.
   */
  /**
   * The routes whose path regex matches `requestPath`, with their captures,
   * in registration order: from {@link #staticMatches} for a path a route
   * names literally, else from the route tree.
   */
  #matchPath(routes: Route[], requestPath: string): RouteTreeMatches {
    let table = this.#staticMatches;
    if (
      table === undefined ||
      this.#staticVersion !== this.#routesVersion ||
      this.#staticLength !== routes.length
    ) {
      table = this.#buildStaticMatches(routes);
    }
    // Most paths name no static route (a param, a wildcard, a miss): a bit
    // of the length and last character rules them out without hashing the
    // path for the map.
    if (this.#staticKeys[staticKey(requestPath)] === 0) {
      return this.#routeTree.match(routes, requestPath);
    }
    return table.get(requestPath) ?? this.#routeTree.match(routes, requestPath);
  }

  /** Builds {@link #staticMatches} from the route tree. */
  #buildStaticMatches(routes: Route[]): Map<string, RouteTreeMatches> {
    const table = new Map<string, RouteTreeMatches>();
    const keys = new Uint8Array(STATIC_KEYS);
    this.#staticMatches = table;
    this.#staticKeys = keys;
    this.#staticVersion = this.#routesVersion;
    this.#staticLength = routes.length;
    const facts: RouteFacts[] = [];
    for (let index = 0; index < routes.length; index++) {
      facts.push(routeFacts(routes[index], index));
    }
    this.#routeFacts = facts;
    for (const route of routes) {
      const path = literalPath(route.pathRegexp);
      if (path === undefined || table.has(path)) {
        continue;
      }
      table.set(path, this.#routeTree.match(routes, path));
      keys[staticKey(path)] = 1;
      if (path !== "/") {
        const slashed = `${path}/`;
        table.set(slashed, this.#routeTree.match(routes, slashed));
        keys[staticKey(slashed)] = 1;
      }
    }
    return table;
  }

  getMatchedLayers(options: RouteMatchMethodOptionType): MatchedLayer[] {
    const cache = this.routeCacheLayers;
    // The path, split once for the key and the match alike — or as the
    // caller passed it.
    const requestPath =
      options.requestPath ??
      (this.getRequestPathFromRequestURL(options.requestUrl) || "/");
    // The cache is keyed by the path — with the host only when some route is
    // host-scoped (no other route's match depends on it) — and holds one
    // pipeline per method under it. The path is used as it is: a key built by
    // concatenation is a new string to flatten and hash on every lookup,
    // which cost more than the rest of a hit. `getCacheKey()` is the readable
    // form of the same signature. `routeCacheMax: 0` disables the cache
    // outright, and none of this runs.
    const method = options.requestMethod;
    let cacheKey = requestPath;
    let entry: CachedPipelines | undefined;
    if (cache !== undefined) {
      if (this.#hostScoped) {
        // A host holds no space, so the parts cannot run together.
        cacheKey = `${options.requestHost || "none"} ${requestPath}`;
      }
      entry = cache.get(cacheKey);
      if (entry !== undefined) {
        // Fast path: a `Map.get` and a property read, no allocation.
        const cached = entry[method];
        if (cached !== undefined) {
          return cached;
        }
      }
    }

    return this.#matchLayers(
      options,
      requestPath,
      method,
      cache,
      cacheKey,
      entry,
    );
  }

  /**
   * {@link getMatchedLayers} past a cache miss: the match, cached when the
   * cache is on. Kept apart so the hit path stays small enough for the
   * compiler to inline into the pipeline's start.
   */
  #matchLayers(
    options: RouteMatchMethodOptionType,
    requestPath: string,
    method: string,
    cache: FifoCache<CachedPipelines> | undefined,
    cacheKey: string,
    entry: CachedPipelines | undefined,
  ): MatchedLayer[] {
    const routes = this.routes();
    // The routes whose path regex matches, with its captures, in
    // registration order: the tree answers for every route's regex without
    // running it for most. Indices stay those of `routes()`.
    const found = this.#matchPath(routes, requestPath);
    // Fetch upper-cases only the six standard methods; any other arrives as
    // sent, and routes compare upper case.
    const upperMethod = method.toUpperCase();
    const candidates = found.indices;

    // 1. Match every candidate (method, host, params), preserving
    //    registration order. A plain loop: this is the whole cost of a miss.
    //    Without `routeSpecificity` each match becomes its layers at once;
    //    with it, the matches are ordered first.
    const specificity = this.#routeSpecificity;
    const layers: MatchedLayer[] = [];
    const entries: MatchedEntry[] | undefined = specificity ? [] : undefined;
    const facts = this.#routeFacts;
    const want = requestMethodBits(upperMethod);
    for (let c = 0; c < candidates.length; c++) {
      const routeIndex = candidates[c];
      const fact = facts[routeIndex];
      if ((fact.methods & want) === 0) {
        continue;
      }
      // A route whose every match is the same reuses its layers; a method
      // outside the standard set is still compared as a string below.
      const prebuilt = fact.layers;
      if (
        prebuilt !== undefined &&
        entries === undefined &&
        want !== OTHER_METHOD
      ) {
        for (let l = 0; l < prebuilt.length; l++) {
          layers.push(prebuilt[l]);
        }
        continue;
      }
      const route = routes[routeIndex];
      let matched: matchedRoute | false;
      // Set when the route matched but a captured value would not decode.
      let decodeFailure: string | undefined;
      try {
        matched = this.matchRoute(
          route,
          // The options, not their host: it is read, perhaps through a
          // getter (RequestPipelineOptions), only for a host-scoped route.
          options,
          upperMethod,
          requestPath,
          found.captures[c],
          cache !== undefined,
        );
      } catch (error) {
        if (!(error instanceof ParamDecodeFailure)) {
          throw error;
        }
        // Express 5: the layer whose params cannot be decoded is not run;
        // a 400 `URIError` enters the pipeline at its position instead, so
        // earlier layers still run and error handlers after it see it.
        decodeFailure = error.value;
        matched = {
          host: route.host,
          method: route.method,
          path: route.path,
          callbacks: route.callbacks,
          params: NO_PARAMS,
          subdomains: NO_SUBDOMAINS,
        };
      }

      if (matched === false) {
        continue;
      }

      const entry: MatchedEntry = {
        routeIndex,
        route,
        matched,
        decodeFailure,
        baseUrl: matchBaseUrl(route, requestPath),
        // Verb routes and `all` are route handlers; `use`/`useMethod`
        // middleware is not. The `isEndpoint` tag is the sole source of
        // truth, so method-scoped middleware (`useMethod`) is never treated
        // as a route handler even though it carries an HTTP method. A route
        // that failed to decode is neither: it only raises its error, from
        // its registration slot.
        isRouteHandler:
          route.isEndpoint === true && decodeFailure === undefined,
        // 0 = this router's own routes; > 0 = a mounted sub-router.
        routerId: route.routerGroupId ?? 0,
      };
      if (entries === undefined) {
        appendLayers(layers, entry);
      } else {
        entries.push(entry);
      }
    }

    if (entries !== undefined) {
      // 2. Order the matched route handlers (verb methods + `all`), as the
      //    `routeSpecificity` option asks. Middleware registered via `use`
      //    always keeps its registration order.
      const routeHandlers = entries.filter((entry) => entry.isRouteHandler);
      let ordered: typeof routeHandlers;
      if (typeof specificity === "function") {
        // Custom comparator — `Array.prototype.sort` is stable, so handlers
        // it rates equal keep their registration order.
        ordered = routeHandlers.sort(specificity);
      } else {
        // `true` → BunRouter's built-in specificity ranking (`orderBy` is a
        // stable sort, so equally-specific handlers keep registration order).
        const { iteratees, orders } = this.routeSpecificityIteratees(options);
        ordered = orderBy(routeHandlers, iteratees, orders);
      }

      // 3. Middleware entries keep their slot; route-handler slots are
      //    filled from the ordered list, then flattened into layers.
      let handlerCursor = 0;
      for (const entry of entries) {
        appendLayers(
          layers,
          entry.isRouteHandler ? ordered[handlerCursor++] : entry,
        );
      }
    }

    // A pipeline with a `throttle()` or `skipThrottle()` in it is recorded
    // for them per request; the others are not.
    if (
      this.#throttled &&
      layers.some((layer) => isThrottleCallback(layer.callback))
    ) {
      THROTTLED_PIPELINES.add(layers);
    }

    // 5. Cache, evicting the oldest entry when full. Skipped entirely when the
    //    cache is disabled (`routeCacheMax: 0`).
    if (cache !== undefined) {
      if (entry !== undefined) {
        entry[method] = layers;
      } else if (cache.admits()) {
        // The lookup above missed, so the key is new: no entry is built for
        // one the cache would not store.
        const created: CachedPipelines = nullRecord();
        created[method] = layers;
        cache.add(cacheKey, created);
      }
    }

    return layers;
  }

  /**
   * Runs the request through the matched pipeline using Express 5 semantics:
   *
   * - middleware and route handlers run in registration order;
   * - a callback with 4 parameters is an **error handler**;
   * - a thrown error, a rejected promise, or `next(err)` switches the pipeline
   *   into *error mode* — regular middleware/handlers are skipped and only
   *   error handlers run (invoked as `(err, req, res, next)`);
   * - an error handler that calls `next()` with no argument clears the error
   *   and resumes normal processing; `next(err)` keeps propagating;
   * - `next('route')` skips the rest of the current route's callbacks;
   * - `next('router')` exits the current mounted sub-router and hands off to
   *   the next matching router (a sibling mount, or the parent's own routes);
   *   from the router's own routes it abandons the whole pipeline;
   * - `next()` is the **only** way to advance the pipeline, and it may be
   *   called later — from a timer or an I/O callback — as Express allows: a
   *   layer that returns without responding or calling `next()` parks the
   *   pipeline until it does either. One that never does leaves the request
   *   hanging until `timeout` (when given) fails it with `Request Timedout`.
   *   A handler's return value is ignored;
   * - an error raised after the response started still runs the error
   *   handlers, as in Express; one none of them handles destroys a streamed
   *   response mid-body (Express's finalhandler destroys the socket) and is
   *   logged, since the status line has already gone out;
   * - an unhandled error is re-thrown for the adapter's final error handler.
   */
  async handle(
    options: PipelineOptions,
  ): Promise<matchedRoute | true | undefined> {
    return this.dispatch(options);
  }

  /**
   * {@link handle}, without the promise when none is needed: the result comes
   * back synchronously when every layer that ran finished synchronously
   * (responded or called `next()` before returning), and as a promise from the
   * first layer that did not — an async handler, or one parked on a later
   * `next()`. Errors follow the same split: thrown synchronously, or as a
   * rejection. Semantics are otherwise identical; the adapters call this so a
   * synchronous request reaches `Bun.serve` as a `Response`, with no promise
   * or microtask in between.
   */
  dispatch(
    options: PipelineOptions,
  ):
    matchedRoute | true | undefined | Promise<matchedRoute | true | undefined> {
    const state = this.#startPipeline(options);
    const result = this.#run(state);
    return result === PARKED ? state.async!.promise : result;
  }

  /**
   * {@link dispatch} for serving a request, finishing it through `hooks`:
   * `hooks.respond(options, outcome)` — synchronously when every layer
   * finished synchronously, else as the pipeline's one promise, which
   * settles with `hooks.stream(options, response)` instead the moment the
   * response opens a stream (the pipeline still running behind it). An
   * unhandled error is thrown or rejected as `hooks.error(options, error)`;
   * one after a stream settled the result goes to `hooks.lateError`.
   *
   * Serving an asynchronous request costs one promise in all — no wrapper
   * around the pipeline's, as {@link awaitPipelineOrStream} over
   * {@link dispatch} would add. The adapters and `fetch()` serve through it.
   */
  serveRequest<R>(
    options: PipelineOptions,
    hooks: ServeHooks<R>,
  ): R | Promise<R> {
    const state = this.#startServing(options, hooks);
    let result: RunResult;
    try {
      result = this.#run(state);
    } catch (error) {
      throw hooks.error(options, error);
    }
    return result === PARKED
      ? state.async!.promise
      : hooks.respond(options, result);
  }

  /** A fresh pipeline for `options`, over its matched layers. */
  #startPipeline(options: PipelineOptions): DispatchState {
    return {
      options,
      layers: this.#pipelineLayers(options),
      index: 0,
      hasError: false,
      currentError: undefined,
      matchedRoute: undefined,
      exitedRouters: undefined,
      paramsBoundToRoute: -1,
      async: undefined,
      serve: undefined,
    };
  }

  /** {@link #startPipeline}, settling through `serve`. */
  #startServing<T>(
    options: PipelineOptions,
    serve: ServeHooks<T>,
  ): ServeState<T> {
    return {
      options,
      layers: this.#pipelineLayers(options),
      index: 0,
      hasError: false,
      currentError: undefined,
      matchedRoute: undefined,
      exitedRouters: undefined,
      paramsBoundToRoute: -1,
      async: undefined,
      serve,
    };
  }

  /** A fresh pipeline's matched layers, the request prepared for them. */
  #pipelineLayers(options: PipelineOptions): MatchedLayer[] {
    const layers = this.getMatchedLayers(options);
    if (this.#throttled && THROTTLED_PIPELINES.has(layers)) {
      recordThrottlePipeline(options.request, layers);
    }
    // Where a bare `res.upgradeToWebsocket()` reads router-wide upgrade
    // defaults: the outermost router running the request.
    options.response.webSocketUpgradeDefaults ??= this;
    return layers;
  }

  /**
   * Runs layers from `state.index` until the pipeline ends — returning its
   * outcome, or throwing its unhandled error — or until a layer has not
   * finished when it returns: the pipeline then parks on it (see `#park`)
   * and this returns {@link PARKED}; the rest runs when the layer finishes,
   * and settles the pipeline's promise.
   */
  #run<T>(state: PipelineState<T>): RunResult {
    const { layers } = state;
    const { request, response } = state.options;

    for (; state.index < layers.length; state.index++) {
      // A complete response ends the pipeline — unless an error is pending,
      // which the error handlers still see, as in Express. An open stream
      // does not: the layer that called next() handed it on.
      if (response.headersSent && !state.hasError && !response.isStreamOpen) {
        break;
      }

      const layer = layers[state.index];

      // A sub-router exited via next('router') is fully skipped — including
      // its error handlers — wherever specificity ordering placed its layers.
      if (
        state.exitedRouters !== undefined &&
        state.exitedRouters.has(layer.routerId)
      ) {
        continue;
      }

      // Error-mode gate: regular layers run only when there is no active
      // error; error handlers run only when there is one.
      if (state.hasError !== layer.isErrorHandler) {
        continue;
      }

      // A body left unread by `deferBody` is read before the first route
      // handler, with the options any middleware set for the request; a read
      // that fails enters error mode here, as body-parser's next(err) does.
      // A `requestParsing()` among the route's callbacks reads it itself,
      // under the options it sets, so the read waits for the first callback
      // after it.
      if (
        layer.isRouteHandler &&
        request.hasDeferredBody === true &&
        !isDeferredBodyReader(layer.callback)
      ) {
        const reading = request.readDeferredBody();
        if (reading !== undefined) {
          this.#ensureAsync(state);
          reading.then(
            () => this.#continue(state),
            (error: unknown) => {
              state.hasError = true;
              state.currentError = error;
              this.#continue(state);
            },
          );
          return PARKED;
        }
      }

      if (layer.isRouteHandler) {
        // Bind params once per *route*, not once per callback. Express sets
        // them when a route is entered and lets that route's callbacks share
        // them, so a middleware may replace `req.params` for the handlers that
        // follow it in the same route — re-binding on every callback would
        // silently undo that.
        //
        // The match comes from the matched-pipeline cache and is shared by
        // every request with the same signature, so each request gets its
        // own copy: an in-place write must never reach another request.
        if (layer.routeIndex !== state.paramsBoundToRoute) {
          // A match made for this request alone (the cache off) is bound as
          // it is, except the shared empty params. A flag rather than
          // `Object.isFrozen`, which measured slower on every request.
          const params = layer.matched.params;
          request.params =
            this.routeCacheLayers !== undefined || params === NO_PARAMS
              ? copyParams(params)
              : params;
          // Express sets `req.route` on entering a route. `req.subdomains` is
          // left alone: it is the request's subdomain list (a `string[]`),
          // while a `domain()` pattern's captures are already in `params`.
          request.route = layer.matched;
          state.paramsBoundToRoute = layer.routeIndex;
        }
        state.matchedRoute = layer.matched;
      }

      const step: LayerStep = {
        nextCalled: false,
        nextArg: undefined,
        returned: undefined,
      };
      // Answers `true` when the call was taken (the first for this layer),
      // so a caller outside the layer (a response gate's refusal) can tell a
      // pipeline that has moved on.
      const next: NextFunction = (arg) => {
        if (step.nextCalled) {
          return;
        }
        step.nextCalled = true;
        step.nextArg = arg;
        // A late `next()` wakes the pipeline parked on this layer — found
        // through the pipeline, not a wake closure built per park.
        const wait = state.async?.wait;
        if (wait !== undefined && wait.step === step) {
          this.#wake(state, wait, NEXT_CALLED);
        }
        return true;
      };

      // Express sets both on entering each layer: `baseUrl` to the layer's
      // mount (restored to `""` outside it), and `next` so response helpers
      // such as `res.format()` can hand an error to the pipeline.
      request.baseUrl = layer.baseUrl;
      request.next = next;

      let invoked: LayerResult | PromiseLike<LayerResult>;
      try {
        if (layer.isErrorHandler) {
          // An error handler's response is checked against a declared
          // contract but only reported, never refused (plan Q-H2).
          markResponseErrorPath(response, true);
          // Inside it, `err.req` is this request, whoever else the same
          // error object reaches (a constant error, a shared rejection).
          invoked = callErrorHandler(
            layer.callback,
            state.currentError,
            request,
            response,
            next,
          );
        } else {
          invoked = layer.callback(request, response, next);
        }
      } catch (error) {
        if (this.#settleLayer(state, step, true, error)) {
          return this.#finishPipeline(state);
        }
        continue;
      }

      // A genuinely async handler: unless it already finished (called next()
      // or sent a complete response before returning its promise), the rest
      // of the pipeline waits for it — or for its next(), or a response,
      // whichever comes first, as Express does not wait on the promise.
      if (isPromiseLike(invoked)) {
        const pending = invoked;
        if (layerFinished(step, response)) {
          this.#watchLateRejection(state, pending);
          if (returnsValue(layer.callback)) {
            this.#watchStrayReturn(state, layer, step, pending);
          }
        } else {
          return this.#park(state, step, pending);
        }
      } else {
        step.returned = invoked;
        if (!layerFinished(step, response)) {
          // A `returns()` handler's value is sent here, where the pipeline
          // would otherwise park: a handler that responds never gets here.
          if (invoked !== undefined && returnsValue(layer.callback)) {
            const failed = this.#sendReturned(state, layer, invoked);
            if (failed !== undefined) {
              if (this.#settleLayer(state, step, true, failed.error)) {
                return this.#finishPipeline(state);
              }
              continue;
            }
          }
          // The layer has not finished: park until it calls next(), responds,
          // or its stream ends, as Express waits for a `next` handed to a
          // callback.
          if (!layerFinished(step, response)) {
            return this.#park(state, step, undefined);
          }
        } else if (
          returnsValue(layer.callback) &&
          isStrayReturn(invoked, response, step.nextCalled)
        ) {
          this.#warnReturn(state, layer, invoked, "after-send");
        }
      }

      if (this.#settleLayer(state, step, false, undefined)) {
        return this.#finishPipeline(state);
      }
    }

    return this.#finishPipeline(state);
  }

  /**
   * The pipeline's {@link AsyncPipeline}, created on its first park: one
   * promise for the whole pipeline, and one listener on the response that
   * every later wait shares — it wakes the wait in progress, and (for
   * {@link dispatchOrStream}) settles the promise with the stream the moment
   * one opens.
   */
  #ensureAsync<T>(
    state: PipelineState<T>,
  ): AsyncPipeline<PipelineOutcome> | AsyncPipeline<T> {
    if (state.async !== undefined) {
      return state.async;
    }
    let pipeline: AsyncPipeline<PipelineOutcome> | AsyncPipeline<T>;
    if (state.serve === undefined) {
      pipeline = state.async = new PendingPipeline<PipelineOutcome>();
    } else {
      pipeline = state.async = new PendingPipeline<T>();
    }
    // A socket-free `fetch()`'s exchange learns of it, so that the caller
    // leaving rejects it (see `SocketFreeExchange.park`). A served request
    // pays this check, only when its pipeline waits.
    const native = state.options.request.request;
    const exchange = SOCKET_FREE in native ? native[SOCKET_FREE] : undefined;
    if (exchange instanceof SocketFreeExchange) {
      exchange.park(pipeline);
    }
    const { response } = state.options;
    response.whenResponded((streamed) => {
      if (
        state.serve !== undefined &&
        !pipeline.settled &&
        response.isStreamOpen
      ) {
        pipeline.settled = true;
        state.async!.resolve(state.serve.stream(state.options, streamed));
      }
      const wait = pipeline.wait;
      if (wait !== undefined) {
        this.#onResponded(state, wait);
      }
    });
    return pipeline;
  }

  /**
   * Parks the pipeline on a layer that returned without finishing (see
   * {@link layerFinished}) and returns {@link PARKED}. It moves on at the
   * layer's `next()`, its promise (`pending`) settling, a complete response,
   * its open stream ending — whichever comes first — or fails after `timeout`
   * ms while nothing has been sent (`0`/unset: no limit). A settlement of
   * `pending` after the pipeline moved on is stale: a rejection is logged
   * (see {@link #lateRejection}), anything else ignored.
   */
  #park<T>(
    state: PipelineState<T>,
    step: LayerStep,
    pending: PromiseLike<LayerResult> | undefined,
  ): typeof PARKED {
    const pipeline = this.#ensureAsync(state);
    const { response, timeout } = state.options;
    const wait: ActiveWait = {
      step,
      timer: undefined,
      stopStreamWatch: undefined,
      timedOut: false,
    };
    pipeline.wait = wait;
    if (pending !== undefined) {
      const layer = state.layers[state.index];
      pending.then(
        (value) => {
          // Already in a microtask: go on directly.
          if (this.#claim(state, wait)) {
            this.#resume(state, wait, { kind: "settled", value });
          } else if (
            !wait.timedOut &&
            returnsValue(layer.callback) &&
            isStrayReturn(value, response, step.nextCalled)
          ) {
            // Settled after the handler responded: not sent. One that
            // settles after the request timed out is the timeout's to report.
            this.#warnReturn(state, layer, value, "after-send");
          }
        },
        (error: unknown) => {
          if (this.#claim(state, wait)) {
            this.#resume(state, wait, { kind: "threw", error });
          } else {
            this.#lateRejection(state, error);
          }
        },
      );
    }
    if (response.isStreamOpen) {
      this.#watchStream(state, wait);
    } else if (response.headersSent) {
      this.#wake(state, wait, RESPONDED);
    } else if (timeout !== undefined && timeout > 0) {
      wait.timer = setTimeout(() => {
        if (!response.headersSent) {
          wait.timedOut = true;
          this.#wake(state, wait, TIMED_OUT);
        }
      }, timeout);
    }
    return PARKED;
  }

  /** A response arrived while parked: a complete one ends the wait. */
  #onResponded<T>(state: PipelineState<T>, wait: ActiveWait): void {
    if (wait.timer !== undefined) {
      clearTimeout(wait.timer);
      wait.timer = undefined;
    }
    if (state.options.response.isStreamOpen) {
      this.#watchStream(state, wait);
    } else {
      this.#wake(state, wait, RESPONDED);
    }
  }

  /** Waits for the open stream to end (at once, if it already has). */
  #watchStream<T>(state: PipelineState<T>, wait: ActiveWait): void {
    wait.stopStreamWatch = state.options.response.onceStreamEnded(() =>
      this.#wake(state, wait, STREAM_ENDED),
    );
  }

  /**
   * Ends `wait` if it is still the one in progress, clearing what it set up;
   * `false` when something else ended it first.
   */
  #claim<T>(state: PipelineState<T>, wait: ActiveWait): boolean {
    const pipeline = state.async!;
    if (pipeline.wait !== wait) {
      return false;
    }
    pipeline.wait = undefined;
    if (wait.timer !== undefined) {
      clearTimeout(wait.timer);
      wait.timer = undefined;
    }
    wait.stopStreamWatch?.();
    return true;
  }

  /**
   * Ends `wait` from a `next()`, a response, a stream's end or the timer, and
   * goes on in a microtask — never inside the call that woke it. That is not
   * only about running the next layers outside a handler's `next()`: a
   * handler may send and then call `next(err)` in the same tick, and Express
   * still runs the error handlers for that error, so the layer is read once
   * that tick is over. The timer has no handler on the stack, and fails the
   * pipeline at once.
   */
  #wake<T>(
    state: PipelineState<T>,
    wait: ActiveWait,
    outcome: LayerWait,
  ): void {
    if (!this.#claim(state, wait)) {
      return;
    }
    if (outcome === TIMED_OUT) {
      this.#resume(state, wait, outcome);
    } else {
      queueMicrotask(() => this.#resume(state, wait, outcome));
    }
  }

  /** Moves on from an ended wait as if its layer had finished then. */
  #resume<T>(
    state: PipelineState<T>,
    wait: ActiveWait,
    outcome: LayerWait,
  ): void {
    const { step } = wait;
    const { response } = state.options;
    let result: RunResult;
    try {
      switch (outcome.kind) {
        case "timeout":
          this.#hintReturnValue(state, step);
          throw createRequestTimeoutError();
        case "threw":
          if (this.#settleLayer(state, step, true, outcome.error)) {
            result = this.#finishPipeline(state);
          } else {
            state.index++;
            result = this.#run(state);
          }
          break;
        case "settled":
          step.returned = outcome.value;
          if (!layerFinished(step, response) && !streamEnded(response)) {
            // A `returns()` handler's value, sent now that it settled.
            const layer = state.layers[state.index];
            const failed =
              outcome.value !== undefined && returnsValue(layer.callback)
                ? this.#sendReturned(state, layer, outcome.value)
                : undefined;
            if (failed !== undefined) {
              if (this.#settleLayer(state, step, true, failed.error)) {
                result = this.#finishPipeline(state);
              } else {
                state.index++;
                result = this.#run(state);
              }
              break;
            }
          }
          // Resolved without finishing: keep waiting for next(), a response
          // or the stream's end, as for a synchronous layer.
          if (!layerFinished(step, response) && !streamEnded(response)) {
            result = this.#park(state, step, undefined);
            break;
          }
          result = this.#advance(state, step);
          break;
        default:
          // next(), a complete response, or the stream ended. A promise
          // still pending is watched by its stale handlers in #park.
          result = this.#advance(state, step);
      }
    } catch (error) {
      this.#fail(state, error);
      return;
    }
    if (result !== PARKED) {
      this.#complete(state, result);
    }
  }

  /**
   * On a timeout: when the route handler the pipeline waited on returned a
   * value (awaited, for a promise), logs once per route that return values
   * are ignored. Only ever on the timeout path; a middleware, an error
   * handler, a handler that returned `undefined` and a `returns()` handler
   * (whose value was sent, or is one it does not send) log nothing.
   */
  #hintReturnValue<T>(state: PipelineState<T>, step: LayerStep): void {
    const layer = state.layers[state.index];
    if (
      step.returned === undefined ||
      layer === undefined ||
      !layer.isRouteHandler ||
      layer.isErrorHandler ||
      returnsValue(layer.callback)
    ) {
      return;
    }
    const { request, response } = state.options;
    const method = request.method;
    const path = layer.matched.path;
    const key = `${method} ${path}`;
    this.#returnHinted ??= new Set();
    if (this.#returnHinted.has(key)) {
      return;
    }
    this.#returnHinted.add(key);
    this.logger.warn(returnValueHint(method, path, step.returned, response), {
      method,
      path,
    });
  }

  /**
   * Sends a `returns()` handler's `value` on the response, which has sent
   * nothing complete yet. Answers `{ error }` when the layer is to be
   * handled as having thrown `error` (an `Error` was returned, or held by a
   * returned `reply()`, or sending failed), and `undefined` otherwise: sent, nothing to send, or an open
   * stream. Middleware is never converted, only route and error handlers.
   */
  #sendReturned<T>(
    state: PipelineState<T>,
    layer: MatchedLayer,
    value: LayerResult,
  ): { error: Thrown } | undefined {
    const { response } = state.options;
    if (
      response.headersSent ||
      !(layer.isRouteHandler || layer.isErrorHandler)
    ) {
      return undefined;
    }
    let outcome;
    try {
      outcome = sendReturnValue(
        value,
        response,
        state.options.request.method,
        layer.matched.path,
      );
    } catch (error) {
      // Sending failed (a value JSON cannot encode, a refused response):
      // handled as the handler's own throw.
      return { error };
    }
    if (outcome === "error") {
      return { error: value };
    }
    if (outcome === "unsendable") {
      this.#warnReturn(state, layer, value, "unsendable");
    }
    return undefined;
  }

  /**
   * Watches an async `returns()` handler that responded before its promise
   * settled: a value it then resolves to is not sent, and warns.
   */
  #watchStrayReturn<T>(
    state: PipelineState<T>,
    layer: MatchedLayer,
    step: LayerStep,
    pending: PromiseLike<LayerResult>,
  ): void {
    const { response } = state.options;
    const check = (value: LayerResult): void => {
      if (isStrayReturn(value, response, step.nextCalled)) {
        this.#warnReturn(state, layer, value, "after-send");
      }
    };
    if (isNativePromise(pending)) {
      const status = Bun.peek.status(pending);
      if (status === "fulfilled") {
        // A settled promise's value is never a thenable: resolving one
        // adopts it.
        const value = Bun.peek(pending);
        if (!isPromiseLike(value)) check(value);
        return;
      }
      if (status === "rejected") {
        return;
      }
    }
    pending.then(check, () => {});
  }

  /** Logs a `returns()` warning, once per route. */
  #warnReturn<T>(
    state: PipelineState<T>,
    layer: MatchedLayer,
    value: LayerResult,
    reason: "unsendable" | "after-send",
  ): void {
    const route = `${state.options.request.method} ${layer.matched.path}`;
    this.#returnWarned ??= new Set();
    if (this.#returnWarned.has(route)) {
      return;
    }
    this.#returnWarned.add(route);
    this.logger.warn(returnValueWarning(route, value, reason), {
      method: state.options.request.method,
      path: layer.matched.path,
    });
  }

  /** Applies a finished layer and runs the rest of the pipeline. */
  #advance<T>(state: PipelineState<T>, step: LayerStep): RunResult {
    if (this.#settleLayer(state, step, false, undefined)) {
      return this.#finishPipeline(state);
    }
    state.index++;
    return this.#run(state);
  }

  /** Runs the rest of a parked pipeline from `state.index`, and settles it. */
  #continue<T>(state: PipelineState<T>): void {
    let result: RunResult;
    try {
      result = this.#run(state);
    } catch (error) {
      this.#fail(state, error);
      return;
    }
    if (result !== PARKED) {
      this.#complete(state, result);
    }
  }

  /**
   * Resolves the pipeline's promise — through `hooks.respond` when serving —
   * unless a stream already did.
   */
  #complete<T>(state: PipelineState<T>, outcome: PipelineOutcome): void {
    if (state.serve === undefined) {
      const dispatched = state.async!;
      if (dispatched.settled) {
        return;
      }
      dispatched.settled = true;
      dispatched.resolve(outcome);
      return;
    }
    const pipeline = state.async!;
    if (pipeline.settled) {
      return;
    }
    pipeline.settled = true;
    try {
      pipeline.resolve(state.serve.respond(state.options, outcome));
    } catch (error) {
      pipeline.reject(error);
    }
  }

  /**
   * Rejects the pipeline's promise (with `hooks.error`'s error when serving)
   * — or, once a stream settled it, hands the error to `hooks.lateError`.
   */
  #fail<T>(state: PipelineState<T>, error: Thrown): void {
    const pipeline = state.async!;
    const serve = state.serve;
    if (!pipeline.settled) {
      pipeline.settled = true;
      pipeline.reject(
        serve === undefined ? error : serve.error(state.options, error),
      );
      return;
    }
    serve?.lateError(state.options, error);
  }

  /**
   * A layer's promise that is still pending after the pipeline moved on (it
   * called next() or responded first): a later rejection cannot enter the
   * pipeline any more, so it is logged, and an open stream is cut off as for
   * any error after the response started.
   */
  #watchLateRejection<T>(
    state: PipelineState<T>,
    pending: PromiseLike<LayerResult>,
  ): void {
    // An async handler that finished before returning — the common case —
    // returns a promise already fulfilled: nothing can come of it.
    if (
      pending instanceof Promise &&
      Bun.peek.status(pending) === "fulfilled"
    ) {
      return;
    }
    pending.then(undefined, (error: unknown) => {
      this.#lateRejection(state, error);
    });
  }

  /** Logs a layer's rejection after the pipeline moved on, cutting a stream off. */
  #lateRejection<T>(state: PipelineState<T>, error: Thrown): void {
    this.logger.error("Error from a handler after it had moved on", {
      error: readError(error),
    });
    const { response } = state.options;
    if (response.isStreamOpen) {
      response.destroy(error);
    }
  }

  /**
   * Applies a finished layer's outcome to `state` — a throw, a response, or
   * what it passed to `next()` — and reports whether the pipeline ends here.
   * On `false` the caller moves to the layer after `state.index` (which
   * `next('route')` may already have advanced).
   */
  #settleLayer<T>(
    state: PipelineState<T>,
    step: LayerStep,
    threw: boolean,
    thrownError: Thrown,
  ): boolean {
    const { response } = state.options;
    const layer = state.layers[state.index];
    const { nextCalled, nextArg } = step;

    if (this.localOptions?.debug) {
      this.logger.debug("pipeline layer executed", {
        state: layer.isErrorHandler
          ? "error_handler"
          : layer.isRouteHandler
            ? "route_handler"
            : "middleware",
        path: state.matchedRoute?.path,
        hasSentHeaders: response.headersSent,
        nextFnCalled: nextCalled,
        sentResp: !!step.returned,
      });
    }

    // 1. A synchronous throw or a rejected promise enters error mode.
    if (threw) {
      state.hasError = true;
      state.currentError = thrownError;
      return false;
    }

    // next(err): anything but nothing, `null`, or a control string.
    const nextError =
      nextCalled &&
      !isUndefined(nextArg) &&
      !isNull(nextArg) &&
      nextArg !== "skip" &&
      nextArg !== "route" &&
      nextArg !== "router";

    // 2. The layer produced the response itself (and raised no error). An
    //    error handler that responds has handled its error.
    //    An open stream handed on with next() keeps the pipeline going
    //    (the next layer may write to it or end it, as in Express), so it
    //    falls through to the next() cases below.
    if (
      response.headersSent &&
      !nextError &&
      !(nextCalled && response.isStreamOpen)
    ) {
      if (layer.isErrorHandler) {
        state.hasError = false;
      }
      return true;
    }

    // 3. next('router') — exit the current router. From a mounted
    //    sub-router (routerId > 0) this skips every remaining layer of that
    //    mount and hands off to the next matching router / the parent's own
    //    routes. From the router's own routes (routerId 0) it abandons the
    //    whole pipeline, exactly like Express.
    if (nextArg === "router") {
      if (layer.routerId === 0) {
        return true;
      }
      (state.exitedRouters ??= new Set<number>()).add(layer.routerId);
      return false;
    }

    // 4. next('route') — skip the remaining callbacks of the current route.
    if (nextArg === "route") {
      state.hasError = false;
      const { routeIndex } = layer;
      const { layers } = state;
      while (
        state.index + 1 < layers.length &&
        layers[state.index + 1].routeIndex === routeIndex
      ) {
        state.index++;
      }
      return false;
    }

    // 5. next(err) — an explicit error; hand off to error handlers. An object
    //    is the error as given, as in Express (and as a thrown one is); only a
    //    primitive is wrapped in an `Error`.
    if (nextError) {
      state.hasError = true;
      state.currentError = isObject(nextArg)
        ? nextArg
        : new Error(String(nextArg));
      return false;
    }

    // 6. next() / next('skip') — clear any active error and continue. An
    //    error handler handing the pipeline back ends its report-only spell.
    if (state.hasError) {
      state.hasError = false;
      markResponseErrorPath(response, false);
    }
    return false;
  }

  /** The pipeline's result once no layer is left to run (or one ended it). */
  #finishPipeline<T>(state: PipelineState<T>): matchedRoute | true | undefined {
    const { response } = state.options;
    if (response.headersSent) {
      if (state.hasError) {
        // No error handler took it, and the status line is gone: as Express's
        // finalhandler, cut a streamed response off rather than let it hang
        // open, and log what happened.
        this.logger.error("Unhandled error after the response was sent", {
          error: readError(state.currentError),
        });
        response.destroy(state.currentError);
      }
      return state.matchedRoute ?? true;
    }

    if (state.hasError) {
      this.throwError(state.currentError);
    }

    // The pipeline ran to exhaustion via next() (or nothing matched): the
    // request is genuinely unhandled — the adapter turns this into a 404.
    return undefined;
  }

  /** Re-throws a pipeline error, wrapping a primitive in an `Error`. */
  private throwError(errorThrown: Thrown): never {
    if (errorThrown instanceof Error || isObject(errorThrown)) {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- rethrows an object unchanged, Error or not; error handlers and the adapter match on its class and fields
      throw errorThrown;
    } else if (isString(errorThrown) || isNumeric(errorThrown)) {
      throw new Error(String(errorThrown));
    } else {
      throw new Error("An error was triggered in a middleware handler");
    }
  }
}
