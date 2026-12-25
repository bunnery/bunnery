/**
 * `@bunnery/cache/http`: response caching for @bunnery/common's
 * `BunRouter` and both HTTP adapters.
 *
 * ```ts
 * import { createCache, memoryDriver } from "@bunnery/cache";
 * import { addCacheTags, cacheResponse } from "@bunnery/cache/http";
 *
 * const cache = createCache({ driver: memoryDriver() });
 * const pages = cacheResponse(cache, { ttl: 60_000 });
 * router.get("/posts/:id", pages, async (req, res) => {
 *   addCacheTags(res, `post:${req.params.id}`);
 *   res.json(await loadPost(req.params.id));
 * });
 * ```
 */
export { cacheResponse } from "./cacheResponse";
export type {
  CacheResponseMiddleware,
  CacheResponseOptions,
  CacheStatus,
} from "./cacheResponse";
export { coalesceRequests } from "./coalesce";
export type { CoalesceRequestsOptions } from "./coalesce";
export { addCacheTags } from "./tags";
export { idempotency } from "./idempotency";
export type { IdempotencyOptions } from "./idempotency";
