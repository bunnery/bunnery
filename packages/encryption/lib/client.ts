/**
 * `@bunnery/encryption/client`: `encryptRoutes()`, a middleware for
 * `@bunnery/client` that encrypts chosen routes. Browser-safe. Its types need
 * `@bunnery/client`.
 */
import type { ClientMiddleware, RequestContext } from "@bunnery/client";
import type { Encryptor } from "./encryptor";
import type { EncryptedExchange } from "./fetch";
import { encryptedFetch, isSealing } from "./fetch";
import { checkMaxBytes } from "./format";

/** Which routes {@link encryptRoutes} encrypts: those of the manifest, and those listed. */
export interface EncryptRoutesOptions<K extends string = string> {
  /**
   * The manifest `bun-client generate` writes beside the route map, the one
   * `createClient()` takes. The routes it marks `encrypted: true` are
   * encrypted. The server marks them: they are the ones `encryptedRoute()`
   * covers. Default: none, and only `routes` are encrypted.
   */
  manifest?: { readonly [Key in K]?: object };
  /**
   * Routes to encrypt besides, by their key in the route map
   * (`"POST /payments/:id"`). With a manifest, each must be in it. Without
   * one, type them with the route map, `encryptRoutes<keyof Routes>(…)`:
   * nothing else notices a misspelt one. Default: none.
   */
  routes?: readonly NoInfer<K>[];
  /**
   * The most bytes a request's body may have, before it is encrypted, as
   * `encryptedFetch()`'s. A larger one is a `RangeError`, is not sent and is
   * not tried again. Set the same number as the `maxBytes` of
   * `encryptedRoute()`. Default: 10,485,760, which is 10 MiB.
   */
  maxBytes?: number;
  /**
   * For debugging, in development: called with each exchange of a route this
   * encrypts, its request before it is encrypted and its reply after it is
   * opened, as `encryptedFetch()`'s `onExchange`. Once for each attempt. What
   * is sent does not change, and an error it throws is logged to the console.
   * Default: none.
   */
  onExchange?: (exchange: EncryptedExchange) => void | Promise<void>;
}

/** One route of the client's route map: an upper-case method and a path. */
const ROUTE_KEY = /^[A-Z]+ \//;

/** What a path has besides plain text: an escape, a param, a wildcard, an optional group, or a character a pattern reads otherwise. */
const PATH_PARTS =
  /\\(.)|(\/?):(?:"(?:\\.|[^"\\])*"|[$\p{ID_Continue}]+)(?:\((?:[^()\\]|\\.|\([^()]*\))*\))?(\?)?|\*(?:"(?:\\.|[^"\\])*"|[$\p{ID_Continue}]+)|[{}^$.*+?()[\]|\\]/gu;

/** A pattern for the addresses a route's path matches, without regard to case or a last `/`, as a server does. */
function patternOf(path: string): RegExp {
  const source = path.replace(
    PATH_PARTS,
    (part: string, escaped?: string, slash?: string, optional?: string) => {
      if (part === "{") return "(?:";
      if (part === "}") return ")?";
      if (slash !== undefined)
        return optional ? `(?:${slash}[^/]+)?` : `${slash}[^/]+`;
      if (part.length > 1 && part[0] === "*") return ".+";
      return (escaped ?? part).replace(/[{}^$.*+?()[\]|\\/]/, "\\$&");
    },
  );
  return new RegExp(`^${source}/?$`, "iu");
}

/**
 * A `@bunnery/client` middleware that encrypts the requests to some routes
 * with the server's public key, and opens their replies. The routes have
 * `encryptedRoute()`, from `@bunnery/encryption/http`. Every other route is
 * sent as it was, and no type changes.
 *
 * ```ts
 * const api = createClient<Routes>({
 *   manifest,
 *   middleware: [encryptRoutes(encryptor, { manifest })],
 * });
 * await api.post("/payments", { body: { card: "4242 4242 4242 4242" } });
 * ```
 *
 * It does what `encryptedFetch()` does, with the same checks: a successful
 * reply that is not encrypted is a `PlaintextReplyError`, and the result's
 * `response` has `encrypted`, which is `false` for an error in plain text.
 * It runs once for each attempt, after the body was validated and encoded, so
 * a retry is another message. `sse()` and streamed replies go through it too.
 *
 * **Put it last in the client's `middleware`.** One before it sees the plain
 * request and the plain reply. One after it, a route's or a call's, sees the
 * encrypted ones: it may set headers, which are not encrypted, and replacing
 * the request throws a `TypeError` before anything is sent.
 *
 * A call is matched by its key in the route map, not by its address. An
 * address that belongs to an encrypted route, called by a key neither the
 * manifest nor `routes` has (`"POST /payments/42"` for `"POST /payments/:id"`),
 * throws a `TypeError`: sent, it would go in plain text.
 *
 * @param encryptor What `createEncryptor()` returned.
 * @param options   Which routes to encrypt.
 * @throws {TypeError} when there is no route to encrypt, or one that is not
 *   like `"POST /payments"` or not in the manifest, for an encryptor made by
 *   something else, and for a `maxBytes` that is not a whole number above 0.
 */
export function encryptRoutes<K extends string>(
  encryptor: Encryptor,
  options: EncryptRoutesOptions<K>,
): ClientMiddleware {
  if (!isSealing(encryptor))
    throw new TypeError("encryptRoutes() takes what createEncryptor() returns");
  const { routes = [], onExchange } = options;
  const maxBytes = checkMaxBytes(options.maxBytes);
  // A manifest is JSON a generator wrote: `encrypted` is read for its truth.
  const manifest = new Map<
    string,
    | { readonly encrypted?: object | string | number | boolean | null }
    | undefined
  >(Object.entries(options.manifest ?? {}));
  for (const route of routes) {
    if (!ROUTE_KEY.test(route))
      throw new TypeError(
        `routes must hold keys like "POST /payments", not ${JSON.stringify(route)}`,
      );
    if (options.manifest !== undefined && !manifest.has(route))
      throw new TypeError(
        `routes has "${route}", which is not a route of the manifest`,
      );
  }
  /** The routes to encrypt, each with its method and the addresses it answers. */
  const encrypted = new Map<string, { method: string; pattern: RegExp }>();
  for (const key of [
    ...[...manifest].flatMap(([key, facts]) => (facts?.encrypted ? key : [])),
    ...routes,
  ]) {
    const space = key.indexOf(" ");
    encrypted.set(key, {
      method: key.slice(0, space),
      pattern: patternOf(key.slice(space + 1)),
    });
  }
  if (encrypted.size === 0)
    throw new TypeError(
      "encryptRoutes() has no route to encrypt: the manifest marks none, and routes names none. Generate the manifest again, or name them in routes",
    );

  /** Whether a call's route is one to encrypt. */
  const isEncrypted = ({ method, path }: RequestContext): boolean => {
    // A route for GET answers HEAD too, without a key of its own.
    const verb =
      method === "HEAD" &&
      !encrypted.has(`HEAD ${path}`) &&
      !manifest.has(`HEAD ${path}`)
        ? "GET"
        : method;
    const key = `${verb} ${path}`;
    if (encrypted.has(key)) return true;
    if (manifest.has(key)) return false;
    // Not a route anybody described. If it is an encrypted one called by its
    // address, sending it would give the body away. A `?` that does not end
    // an optional param starts a query.
    const address = path.replace(/[?#](?=[^/}]).+$/, "");
    for (const [route, { method, pattern }] of encrypted)
      if (method === verb && pattern.test(address))
        throw new TypeError(
          `"${key}" was not sent: it is the address of the encrypted route "${route}". Call that route, with params; if it is another route, add its key to the manifest`,
        );
    return false;
  };

  return async (ctx, next) => {
    if (!isEncrypted(ctx)) return next();
    const { request } = ctx;
    // Bun copies a used request with an empty body, where a browser throws.
    if (request.bodyUsed)
      throw new TypeError(
        "The request's body was already read: a middleware before encryptRoutes() must read a clone of ctx.request",
      );
    /** Puts `value` in `ctx.request`. */
    const put = (property: PropertyDescriptor): void => {
      Object.defineProperty(ctx, "request", {
        ...property,
        configurable: true,
        enumerable: true,
      });
    };
    const send = encryptedFetch(encryptor, {
      maxBytes,
      onExchange,
      fetch: (sealed) => {
        put({
          get: () => sealed,
          set() {
            throw new TypeError(
              "A middleware after encryptRoutes() replaced the request, which would be sent in plain text: put it before encryptRoutes()",
            );
          },
        });
        return next();
      },
    });
    try {
      return await send(request);
    } finally {
      // What ran before this sees its own request again, and may send it again.
      put({ value: request, writable: true });
    }
  };
}
