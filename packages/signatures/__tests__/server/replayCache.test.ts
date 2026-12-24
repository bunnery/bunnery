/**
 * `replayStore()` over real `@bunnery/cache` caches: the memory driver
 * always, Redis when `BUN_CACHE_TEST_REDIS_URL` (or
 * `BUN_JOBS_TEST_REDIS_URL`) is set (`bun scripts/setup-databases.ts
 * --print-env`); unset, it skips visibly, and set but unreachable, it fails.
 * Of many claims of one id at once, from several connections, exactly one
 * is told it was first. The negative control is a store that looks before
 * it writes: it must be caught letting more than one through. A Redis run's
 * keys are under a prefix of its own, deleted by name.
 */
import type { Cache, CacheDriver } from "@bunnery/cache";
import type { ReplayStore } from "../../lib";
import process from "node:process";
import { createCache, memoryDriver, redisDriver } from "@bunnery/cache";
import { RedisClient } from "bun";
import { afterAll, describe, expect, it } from "bun:test";
import { replayStore } from "../../lib/server";

const CACHES = 4;
const CLAIMS_EACH = 8;
const ROUNDS = 25;
const TTL = 60_000;
const PREFIX = `bunnery_signatures_test_${process.pid}_${Date.now().toString(36)}_`;

const REDIS_URL =
  process.env.BUN_CACHE_TEST_REDIS_URL ||
  process.env.BUN_JOBS_TEST_REDIS_URL ||
  undefined;

/** One backend: how to make its caches, and what to delete afterwards. */
interface Backend {
  /** Its name, as in the titles. */
  readonly name: string;
  /** Where it is; `undefined` when not configured. */
  readonly url: string | undefined;
  /**
   * The caches the claims race through. The memory driver is one process's
   * memory, so its caches share one driver; Redis gets a connection each.
   */
  readonly caches: (url: string) => Cache[];
  /** Removes exactly what the run created. */
  readonly cleanup: (url: string) => Promise<void> | void;
}

const BACKENDS: readonly Backend[] = [
  {
    name: "memory",
    url: "memory:",
    caches: () => {
      const driver: CacheDriver = memoryDriver();
      return Array.from({ length: CACHES }, () =>
        createCache({ driver, sweepInterval: 0 }),
      );
    },
    cleanup: () => {},
  },
  {
    name: "redis",
    url: REDIS_URL,
    caches: (url) =>
      Array.from({ length: CACHES }, () =>
        createCache({
          driver: redisDriver({ url, prefix: PREFIX }),
          sweepInterval: 0,
        }),
      ),
    cleanup: async (url) => {
      const client = new RedisClient(url);
      const keys = await client.keys(`${PREFIX}*`);
      if (keys.length > 0) await client.del(...keys);
      client.close();
    },
  },
];

/** For each round, how many of the claims of one id were told they were first. */
async function rounds(stores: readonly ReplayStore[]): Promise<number[]> {
  const winners: number[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    const id = `sig:client:${crypto.randomUUID()}`;
    const claims = await Promise.all(
      stores.flatMap((store) =>
        Array.from({ length: CLAIMS_EACH }, async () => store.claim(id, TTL)),
      ),
    );
    winners.push(claims.filter(Boolean).length);
  }
  return winners;
}

/** Looks, then writes: what a replay store must not do. */
function lookThenWrite(cache: Cache): ReplayStore {
  const ids = cache.namespace("look-then-write");
  return {
    claim: async (id, ttl) => {
      if ((await ids.get(id)) !== undefined) return false;
      // Yield between the look and the write, as a network round trip does.
      await Bun.sleep(0);
      await ids.set(id, 1, { ttl });
      return true;
    },
  };
}

const ONCE = Array.from({ length: ROUNDS }, () => 1);

for (const { name, url, caches: make, cleanup } of BACKENDS) {
  if (url === undefined) {
    describe.skip(`replayStore on ${name}: not configured`, () => {
      it(`set BUN_CACHE_TEST_${name.toUpperCase()}_URL to run it`, () => {});
    });
    continue;
  }
  describe(`replayStore on ${name}`, () => {
    const caches = make(url);
    afterAll(async () => {
      await Promise.all(caches.map((cache) => cache.close()));
      await cleanup(url);
    });

    it("tells exactly one of many claims at once that it was first", async () => {
      expect(await rounds(caches.map((cache) => replayStore(cache)))).toEqual(
        ONCE,
      );
    }, 60_000);

    it("would not, looking before writing (control)", async () => {
      const winners = await rounds(caches.map(lookThenWrite));
      expect(Math.max(...winners)).toBeGreaterThan(1);
    }, 60_000);

    it("forgets an id once its time is over, and not before", async () => {
      const store = replayStore(caches[0] as Cache);
      const id = `sig:client:${crypto.randomUUID()}`;
      expect(await store.claim(id, 1_000)).toBe(true);
      // A later claim does not put the end off.
      await Bun.sleep(400);
      expect(await store.claim(id, 1_000)).toBe(false);
      await Bun.sleep(900);
      expect(await store.claim(id, 1_000)).toBe(true);
    });
  });
}

describe("replayStore on a cache whose backend is down", () => {
  it("rejects the claim rather than let a replay through", async () => {
    const down = memoryDriver();
    down.increment = () => Promise.reject(new Error("down"));
    const cache = createCache({ driver: down, sweepInterval: 0 });
    const outcome = await Promise.resolve(
      replayStore(cache).claim("sig:client:n", TTL),
    ).catch(() => "rejected");
    expect(outcome).toBe("rejected");
    await cache.close();
  });
});
