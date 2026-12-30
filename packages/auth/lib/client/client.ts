/**
 * `createAuthClient`: @bunnery/client's `createClient` over a route map generated
 * from the app's own better-auth instance.
 *
 * Browser-safe: it loads `@bunnery/client` and nothing else at run
 * time, and nothing here runs at load. `__tests__/client/entry.test.ts`
 * walks the entry's import graph, and builds it for a browser.
 */
import type {
  Client,
  ClientConfig,
  ClientFlags,
  RouteEntry,
  RouteMap,
} from "@bunnery/client";
import { createClient } from "@bunnery/client";

/**
 * A route map `bun-client generate` wrote from a better-auth instance's
 * OpenAPI document (its `Routes`), keyed `"VERB /path"` relative to
 * better-auth's base path. It must have better-auth's session route,
 * `"GET /get-session"`, which every instance serves: a map generated from
 * another API is refused at compile time.
 *
 * @bunnery/auth ships no map of its own: the routes are the app's
 * plugin set's, so the app generates its map from its own `auth`.
 */
export type AuthRoutes<R = Record<string, RouteEntry>> = RouteMap<R> & {
  /** better-auth's session route, served by every instance. */
  "GET /get-session": RouteEntry;
};

/** `createClient`'s configuration for the map `R` and the flags `F`. */
type ClientConfigFor<
  R extends RouteMap<R>,
  F extends ClientFlags,
> = NonNullable<Parameters<typeof createClient<R, F>>[0]>;

/**
 * `createAuthClient`'s options: every option of @bunnery/client's `createClient`
 * (`manifest`, `headers`, `middleware`, `retry`, `timeout`, `throwOnError`,
 * …), with `baseUrl` required and `credentials` defaulting to `"include"`.
 *
 * @typeParam R The generated route map.
 * @typeParam F As `createClient`'s second type argument: `{ throwOnError: true }`
 *   and/or `{ undeclaredStatus: "result" }`, which the options must then set.
 */
export type AuthClientOptions<
  R extends AuthRoutes<R>,
  F extends ClientFlags = Record<never, never>,
> = Omit<ClientConfigFor<R, F>, "baseUrl" | "credentials"> & {
  /**
   * better-auth's base URL: the origin, if not the page's, and the base path
   * the instance is mounted at (better-auth's `basePath`, `/api/auth` by
   * default), which the map's routes are relative to. `"/api/auth"` on the
   * page's own origin, `"https://auth.example.com/api/auth"` on another.
   * Trailing slashes are dropped. Required.
   */
  baseUrl: string;
  /**
   * `fetch`'s credentials mode. Default: `"include"`, so the session cookie
   * goes with every request, cross-origin too (the auth server must then
   * allow the page's origin with credentials, and list it in better-auth's
   * `trustedOrigins`). `"same-origin"` keeps it to the page's origin.
   */
  credentials?: RequestInit["credentials"];
};

/**
 * A typed client for the app's better-auth routes: @bunnery/client's
 * `createClient` over the map `bun-client generate` wrote from the app's own
 * `auth`, sending the session cookie with every request.
 *
 * ```ts
 * import { createAuthClient } from "@bunnery/auth/client";
 * import { manifest, type Routes } from "./auth.gen";
 *
 * const authClient = createAuthClient<Routes>({ baseUrl: "/api/auth", manifest });
 * const signedIn = await authClient.post("/sign-in/email", {
 *   body: { email, password },
 * });
 * if (signedIn.ok) console.log(signedIn.data.user.email);
 * const session = await authClient.get("/get-session");
 * ```
 *
 * The map comes from the app's instance with better-auth's `open-api`
 * plugin: `bun-client generate --module ./auth-openapi.ts --out auth.gen.ts`,
 * where the module's default export resolves
 * `{ openapi: await auth.api.generateOpenAPISchema() }`. Pass the generated
 * `manifest` too: it carries each route's declared statuses and its
 * operation names (`authClient.op.signInEmail(…)`). An error status comes
 * back as `{ ok: false, status, error }`, not thrown. With the manifest, a
 * status the route does not declare throws @bunnery/client's
 * `UnexpectedStatusError` (unless `undeclaredStatus: "result"`); without
 * it, no status is checked and `op` has no operations. `throwOnError: true`
 * throws `HttpError` on an error status either way.
 *
 * @typeParam R The generated route map; it must be given.
 * @typeParam F As `createClient`'s second type argument.
 * @throws TypeError when `options` is not an object or `baseUrl` is not a
 *   non-empty string.
 */
export function createAuthClient<
  R extends AuthRoutes<R>,
  F extends ClientFlags = Record<never, never>,
>(options: AuthClientOptions<R, F>): Client<R, F>;
export function createAuthClient(
  options: ClientConfig & { baseUrl: string },
): Client<Record<string, RouteEntry>, AnyFlags> {
  if (typeof options !== "object" || options === null) {
    throw new TypeError("createAuthClient(): options must be an object");
  }
  const baseUrl: string | undefined = options.baseUrl;
  if (typeof baseUrl !== "string" || baseUrl.trim() === "") {
    throw new TypeError(
      'createAuthClient(): baseUrl must be better-auth\'s base URL, such as "/api/auth"',
    );
  }
  // The flags only type the call; what runs is the options as given, with
  // createClient's own defaults for the two flags spelled out.
  return createClient<Record<string, RouteEntry>, AnyFlags>({
    ...options,
    baseUrl: trimTrailingSlashes(baseUrl),
    credentials: options.credentials ?? "include",
    throwOnError: options.throwOnError ?? false,
    undeclaredStatus: options.undeclaredStatus ?? "throw",
  });
}

/** The flags of a client whose options name either value of each. */
interface AnyFlags {
  /** Either: the options say. */
  throwOnError: boolean;
  /** Either: the options say. */
  undeclaredStatus: "throw" | "result";
}

/** `url` without its trailing slashes: the map's paths start with one. */
function trimTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") end--;
  return url.slice(0, end);
}
