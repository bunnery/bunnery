import type { Cache, CacheDriver } from "@bunnery/cache";
import type { Square } from "./cache.dto";
import { Injectable } from "@nestjs/common";
import { memoryDriver, redisDriver } from "@bunnery/cache";
import { InjectCache } from "@bunnery/nest/cache";
import { env } from "../env";
import { SquareDto } from "./cache.dto";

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

/** Squares, worked out once and then answered from the cache for a minute. */
@Injectable()
export class SquaresService {
  constructor(@InjectCache() private readonly cache: Cache) {}

  /** The square of `n`, from the cache when it is there. */
  async square(n: number): Promise<Square> {
    // The loader runs on a miss only, and once however many requests miss
    // together; a slow query or another service's answer goes here.
    const answer = await this.cache.getOrSet(`square:${n}`, () => ({
      n,
      square: n * n,
      computedAt: new Date().toISOString(),
    }));
    // A cached value is read back as `unknown` (another version of the app
    // may have stored it), so it is checked before it is answered.
    return SquareDto.parse(answer);
  }
}
