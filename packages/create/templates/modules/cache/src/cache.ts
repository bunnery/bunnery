import type { BunHttpAdapter } from "@bunnery/common";
import type { Cache, CacheDriver } from "@bunnery/cache";
import { validate } from "@bunnery/common";
import { createCache, memoryDriver, redisDriver } from "@bunnery/cache";
import { z } from "zod";
import { env } from "./env";
import { onClose } from "./lifecycle";
import { Invalid } from "./schemas";

/** What `GET /squares/:n` answers: the square, and when it was worked out. */
const Square = z.object({
  n: z.number(),
  square: z.number(),
  computedAt: z.string(),
});

/**
 * Where cached values are kept, from `CACHE_URL`: in this process's memory
 * when it is unset (each process has its own, emptied on a restart), and on
 * Redis for a `redis://` or `rediss://` URL, shared by every process.
 */
export function cacheDriver(
  url: string | undefined = env.CACHE_URL,
): CacheDriver {
  return url === undefined ? memoryDriver() : redisDriver({ url });
}

/**
 * Puts a cache on the app, closed when the app is (`closeApp`), and a route
 * that answers from it: `GET /squares/:n` works its answer out once, then
 * answers from the cache for a minute. Returns the cache, for anything else
 * the app keeps there.
 */
export async function installCache(app: BunHttpAdapter): Promise<Cache> {
  const cache = createCache({
    driver: cacheDriver(),
    namespace: "app",
    ttl: 60_000,
  });
  onClose(app, () => cache.close());

  app.get(
    "/squares/:n",
    validate(
      {
        params: z.object({ n: z.coerce.number().int().min(0).max(1_000_000) }),
      },
      { onFailure: "respond", responses: { 200: Square, 400: Invalid } },
    ),
    async (req, res) => {
      const { n } = req.params;
      // The loader runs on a miss only, and once however many requests miss
      // together; a slow query or another service's answer goes here.
      const answer = await cache.getOrSet(`square:${n}`, () => ({
        n,
        square: n * n,
        computedAt: new Date().toISOString(),
      }));
      // A cached value is read back as `unknown` (another version of the app
      // may have stored it), so it is checked before it is answered.
      res.json(Square.parse(answer));
    },
  );

  return cache;
}
