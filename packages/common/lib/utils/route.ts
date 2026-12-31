import type { Logger } from "../logging";
import type {
  OutboundDef,
  ResponseOutputMode,
  ResponseValidationMode,
} from "../responseValidation";
import type { CaptureKind } from "./expressPath";
import { routejsHostRegex, routejsPathRegex } from "./routejsPath";

/**
 * A route's callback: any function. A router calls it as the kind its
 * parameter count says (a handler, or an error handler with four).
 */
type RouteCallback = (...args: never[]) => void;

/** Whether `value` is a list of callbacks (each is checked as it is copied). */
function isRouteCallbackList(
  value: readonly RouteCallback[] | RouteCallback,
): value is readonly RouteCallback[] {
  return Array.isArray(value);
}

/** Whether `value` can be a route's callback: a function. */
function isRouteCallback(value: unknown): value is RouteCallback {
  return typeof value === "function";
}

/**
 * What {@link Route.match} returns for a request a route matches: the route's
 * own host, method, path and callbacks, and the request's captures.
 */
export interface matchedRoute {
  /** The route's host pattern, not the request's host. */
  host: string;
  /** The route's method(s), not the request's. */
  method: string;
  /** The route's path, not the request's. */
  path: string;
  /** The route's callbacks. */
  callbacks: RouteCallback[];
  /** The path's (and host's) captures, by key, decoded. */
  params: object;
  /** The host pattern's captures, by key, decoded. */
  subdomains: object;
}

/** What `new Route(…)` takes (the public name is `RouteConstructorOption`). */
export interface RouteOptions {
  /** The route's exact path; `null`/absent for middleware. */
  path?: string | null;
  /** The route's callbacks (a single function is accepted too). */
  callbacks: readonly RouteCallback[] | RouteCallback;
  /** Its name, for `route(name, params)`. */
  name?: string | null;
  /** The prefix a middleware (a route without `path`) matches. */
  group?: string | null;
  /** A host pattern the request's host must match. */
  host?: string | null;
  /** The method, or methods; absent for any. */
  method?: string | string[] | null;
  /** Whether matching is case-sensitive (default `false`). */
  caseSensitive?: boolean | null;
}

// The constructor's checks, their messages and `match()` follow
// `@routejs/router` 3.0.3's `src/route.mjs` (MIT License, Copyright (c) 2023
// routejs; the licence text is in `routejsPath.ts`).
/**
 * A route of a `BunRouter`: what `routes()` lists, and what `RouteClass`
 * builds. Its fields are those `@routejs/router`'s routes had, plus what
 * `BunRouter` records about each route. Every route has every field (unset
 * ones are `undefined`), so all routes share one shape.
 *
 * `new Route(option)` compiles a path in the older routejs syntax (`:x?`,
 * `:x(\d+)`, a bare `*`), as routejs did; a `BunRouter` compiles each path
 * itself (path-to-regexp 8's syntax first) and installs the result.
 */
export class Route {
  /** The host pattern, or `null`/`undefined` for any host. */
  host: string;
  /** The host pattern's regular expression; absent without a host. */
  hostRegexp: RegExp;
  /** The method (upper case), the methods, or `null`/`undefined` for any. */
  method: string;
  /** The exact path; `null` for middleware. */
  path: string;
  /** The path's regular expression (a prefix one for middleware). */
  pathRegexp: RegExp;
  /** Builds the route's path from params, for `route(name, params)`. */
  compilePathRegexpToPath: ((params?: object) => string) | undefined;
  /** The prefix a middleware matches, or the mount a route was flattened in through. */
  group: string;
  /** The route's name, set with `setName()`. */
  name: string;
  /** The keys of the path's captures, in order. */
  params: string[];
  /** The keys of the host's captures, in order. */
  subdomains: string[];
  /** The route's callbacks. */
  callbacks: RouteCallback[];
  /** Whether matching is case-sensitive. */
  caseSensitive: boolean;

  /**
   * `undefined`/`0` for the router's own routes, a positive id for routes
   * flattened in by `use(subRouter)`, so `next('router')` can skip a mount.
   */
  routerGroupId: number | undefined = undefined;
  /** `true` for a verb, `all` or `any` route (a route handler); not for `use` middleware. */
  isEndpoint: boolean | undefined = undefined;
  /**
   * What the matcher does with each capture, by index: a plain parameter, a
   * wildcard (a `string[]`), or a bridged `{*name}`. `undefined` when every
   * capture is a plain parameter.
   */
  paramKinds: CaptureKind[] | undefined = undefined;
  /** How many distinct params the route publishes (for `routeSpecificity`). */
  paramCount: number | undefined = undefined;
  /**
   * The prefix regex of the route's mount (its `group`), whose match on a
   * request path is `req.baseUrl`. `null` for a route outside any mount.
   */
  baseUrlRegexp: RegExp | null | undefined = undefined;
  /**
   * Whether an adapter routes a request whose body could not be decoded to
   * this route; `undefined` while no router or marker decided.
   */
  acceptUndecodableBody: boolean | undefined = undefined;
  /** How many router mounts the route was flattened in through. */
  mountDepth: number | undefined = undefined;
  /** The `responseValidation` of the innermost router that set one. */
  responseValidation: ResponseValidationMode | undefined = undefined;
  /** The `responseOutput` of the innermost router that set one. */
  responseOutput: ResponseOutputMode | undefined = undefined;
  /** The `commonResponses` of every router the route was flattened in through. */
  commonResponses: readonly OutboundDef[] | undefined = undefined;
  /** The logger of the innermost router that set its own. */
  responseLogger: (() => Logger) | undefined = undefined;

  constructor({
    host,
    method,
    path,
    name,
    group,
    callbacks,
    caseSensitive,
  }: RouteOptions) {
    this.caseSensitive = caseSensitive ?? false;
    if (host && !isStringLike(host)) {
      throw new TypeError("route host accepts only string as an argument");
    }

    let methods: string | string[] | null | undefined = method;
    if (methods) {
      if (Array.isArray(methods)) {
        methods = methods.map((each) => {
          if (!isStringLike(each)) {
            throw new TypeError(
              "route method accepts only string or array of string as an argument",
            );
          }
          return String(each).toUpperCase();
        });
      } else if (isStringLike(methods)) {
        methods = String(methods).toUpperCase();
      } else {
        throw new TypeError(
          "route method accepts only string or array of string as an argument",
        );
      }
    }

    if (path && !isStringLike(path)) {
      throw new TypeError("route path accepts only string as an argument");
    }

    if (!isRouteCallbackList(callbacks) && !isRouteCallback(callbacks)) {
      throw new TypeError(
        "route callback accepts only function as an argument",
      );
    }

    const hostCompiled = host
      ? compileOrReject(host, () => routejsHostRegex(host, this.caseSensitive))
      : undefined;
    const pathCompiled = path
      ? compileOrReject(path, () => routejsPathRegex(path, this.caseSensitive))
      : prefixRegex(group || "/", this.caseSensitive);

    // strict-types decision pending: D9, these fields are typed as routejs typed them (string), though an unset one holds null or undefined
    this.host = host as string;
    this.hostRegexp = hostCompiled?.regex as RegExp;
    this.method = methods as string;
    this.path = path as string;
    this.pathRegexp = pathCompiled.regex;
    this.compilePathRegexpToPath = pathCompiled.compile;
    this.group = group as string;
    this.name = name as string;
    this.params = pathCompiled.params.map((param) => param.name) as string[];
    this.subdomains = (hostCompiled?.params.map((param) => param.name) ??
      undefined) as string[];
    this.callbacks = isRouteCallbackList(callbacks)
      ? callbacks.map((callback) => {
          if (!isRouteCallback(callback)) {
            throw new TypeError(
              `${path ? "route" : "middleware"} callback accepts only function as an argument`,
            );
          }
          return callback;
        })
      : [callbacks];
  }

  /** Names the route. */
  setName(name: string): this {
    this.name = name;
    return this;
  }

  /**
   * Matches the route against a request: the route's host, method and path
   * with the request's captures (decoded), or `false`. The method is
   * compared upper case; there is no `HEAD`-answers-`GET` fallback here (the
   * router adds that).
   *
   * @throws TypeError on a missing or non-string method or path, or a
   *   non-string host.
   * @throws URIError when a capture is not valid percent-encoding.
   */
  match({
    host,
    method,
    path,
  }: {
    host: string;
    method: string;
    path: string;
  }): false | matchedRoute {
    if (host && !isStringLike(host)) {
      throw new TypeError("request host accepts only string as an argument");
    }
    if (!method) {
      throw new TypeError("request method is required");
    }
    if (!isStringLike(method)) {
      throw new TypeError("request method accepts only string as an argument");
    }
    if (!path) {
      throw new TypeError("request path is required");
    }
    if (!isStringLike(path)) {
      throw new TypeError("request path accepts only string as an argument");
    }
    if ((this.pathRegexp as RegExp | null) === null) {
      return false;
    }

    const params: Record<string, string> = {};
    const subdomains: Record<string, string> = {};
    const route: matchedRoute = {
      host: this.host,
      method: this.method,
      path: this.path,
      callbacks: this.callbacks,
      params,
      subdomains,
    };

    if (this.hostRegexp) {
      const hostMatch = this.hostRegexp.exec(host);
      if (hostMatch === null) {
        return false;
      }
      const names = this.subdomains;
      if (hostMatch.length > 1 && names.length > 0) {
        for (let i = 1; i < hostMatch.length; i++) {
          if (Object.hasOwn(names, i - 1) && hostMatch[i] !== undefined) {
            subdomains[names[i - 1]] = decodeURIComponent(hostMatch[i]);
          }
        }
      }
    }

    // Typed `string`, but a route made with several methods holds them all.
    const own: string | string[] | null | undefined = this.method;
    if (own) {
      const upper = String(method).toUpperCase();
      if (Array.isArray(own) ? !own.includes(upper) : upper !== own) {
        return false;
      }
    }

    const pathMatch = this.pathRegexp.exec(path);
    if (pathMatch === null) {
      return false;
    }
    const names = this.params;
    if (pathMatch.length > 1 && names.length > 0) {
      for (let i = 1; i < pathMatch.length; i++) {
        if (Object.hasOwn(names, i - 1) && pathMatch[i] !== undefined) {
          params[names[i - 1]] = decodeURIComponent(pathMatch[i]);
        }
      }
    }
    return route;
  }
}

/** A string, or a `String` object, as routejs accepted. */
function isStringLike(value: unknown): value is string {
  return (
    typeof value === "string" ||
    Object.prototype.toString.call(value) === "[object String]"
  );
}

/** Compiles `source` with `compile`, routejs's error in place of any thrown. */
function compileOrReject(
  source: string,
  compile: () => ReturnType<typeof routejsPathRegex>,
): ReturnType<typeof routejsPathRegex> {
  try {
    return compile();
  } catch {
    throw new TypeError(`${source} invalid regular expression`);
  }
}

/**
 * A middleware's prefix regex for `group`, as routejs built it: the exact
 * path's regex with its `$` turned into a lookahead for `/` or the end. Its
 * flags are dropped (routejs rebuilt it from the source alone), which
 * `BunRouter` corrects for its own routes.
 */
function prefixRegex(
  group: string,
  caseSensitive: boolean,
): ReturnType<typeof routejsPathRegex> {
  return compileOrReject(group, () => {
    const compiled = routejsPathRegex(group, caseSensitive);
    return {
      regex: new RegExp(compiled.regex.source.replace(/(\$$)/gm, "(?=/|$)")),
      params: compiled.params,
      compile: compiled.compile,
    };
  });
}
