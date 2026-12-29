import type { BunRequest } from "./BunRequest";

/**
 * The `BunRequest` made over each copy a socket-free `fetch(request)` served,
 * by the caller's own `Request`: the one link from the object the caller
 * holds to the request the handlers saw. Weak, so an entry lasts only as long
 * as the caller keeps its `Request`.
 */
const SERVED = new WeakMap<Request, BunRequest>();

/**
 * Records `req` as the request a socket-free `fetch()` served for `caller`,
 * whose copy `req.request` is.
 *
 * @internal For `BunRequest`.
 */
export function noteCallerRequest(caller: Request, req: BunRequest): void {
  SERVED.set(caller, req);
}

/**
 * The `BunRequest` a socket-free `fetch(request)` served for `request`, the
 * caller's own `Request`. That fetch serves a copy made at entry, so
 * `req.request` is not the caller's object, and state kept against
 * `req.request` (a session, a security decision, an app's own `WeakMap`) is
 * found through this: `bunRequestOf(request)?.request`.
 *
 * `undefined` for a `Request` bunnery never served that way: one `Bun.serve`
 * served, one a `fetch(path, init)` built, or a foreign one. For those,
 * `req.request` is the object the caller sees already. Held weakly, as long
 * as the caller keeps its `Request`.
 *
 * ```ts
 * try {
 *   return await router.fetch(request);
 * } catch {
 *   const req = bunRequestOf(request);
 *   log.warn("request failed", { path: req?.path });
 * }
 * ```
 */
export function bunRequestOf(request: Request): BunRequest | undefined {
  return SERVED.get(request);
}
