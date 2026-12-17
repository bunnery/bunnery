/**
 * `replayStore()` over every @bunnery/cache driver its documentation names.
 * The one thing it stands on is that, of many claims of one id at the same
 * instant from several connections, exactly one is told it was first. The
 * negative control is a store that looks before it writes: it must be caught
 * letting more than one through.
 *
 * SQLite always runs. A server whose URL is unset skips visibly, and one whose
 * URL is set but does not answer fails. The URLs are @bunnery/cache's:
 * `BUN_CACHE_TEST_<X>_URL`, falling back to `BUN_JOBS_TEST_<X>_URL`
 * (`bun scripts/setup-databases.ts --print-env`). Each run's data is under a
 * prefix of its own, deleted by name.
 */
import type { Cache, CacheDriver } from "@bunnery/cache";
import type { ReplayStore } from "../lib/http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import {
  createCache,
  mariadbDriver,
  memoryDriver,
  mongoDriver,
  mysqlDriver,
  postgresDriver,
  redisDriver,
  sqliteDriver,
} from "@bunnery/cache";
import { RedisClient, SQL } from "bun";
import { afterAll, describe, expect, it } from "bun:test";
import { MongoClient } from "mongodb";
import { memoryReplayStore, replayStore } from "../lib/http";

/** The connections that claim at once, and the rounds of it. */
const CACHES = 4;
const CLAIMS_EACH = 8;
const ROUNDS = 25;
const TTL = 60_000;

const PREFIX = `bunnery_encryption_test_${process.pid}_${Date.now().toString(36)}_`;
const TABLES = ["entries", "tags", "stamps", "locks", "bus"];

/** One backend under test. */
interface Backend {
  /** Its name, as in the titles. */
  readonly name: string;
  /** Where it is, or why it is skipped. */
  readonly url: string | undefined;
  /** A driver on this run's own data. */
  readonly make: (url: string) => CacheDriver;
  /** Removes exactly what the run created. */
  readonly cleanup: (url: string) => Promise<void> | void;
}

/** A server's URL from the environment. */
function urlOf(engine: string): string | undefined {
  return (
    process.env[`BUN_CACHE_TEST_${engine}_URL`] ||
    process.env[`BUN_JOBS_TEST_${engine}_URL`] ||
    undefined
  );
}

/** Drops this run's tables. */
async function dropTables(url: string): Promise<void> {
  // Bun takes this option beside the URL only, not in it.
  const sql = new SQL({
    url: url.replace(/([?&])allowPublicKeyRetrieval=[^&]*/, "$1"),
    max: 1,
    ...(/^(?:mysql|mariadb):/.test(url)
      ? { allowPublicKeyRetrieval: true }
      : {}),
  } as SQL.Options);
  try {
    for (const table of TABLES)
      await sql.unsafe(`DROP TABLE IF EXISTS ${PREFIX}${table}`);
  } finally {
    await sql.close();
  }
}

const folder = mkdtempSync(join(tmpdir(), "bunnery-encryption-replay-"));

const BACKENDS: Backend[] = [
  {
    name: "sqlite",
    url: join(folder, "cache.sqlite"),
    make: (path) => sqliteDriver({ path }),
    cleanup: () => rmSync(folder, { recursive: true, force: true }),
  },
  {
    name: "redis",
    url: urlOf("REDIS"),
    make: (url) => redisDriver({ url, prefix: PREFIX }),
    cleanup: async (url) => {
      const client = new RedisClient(url);
      const keys = await client.keys(`${PREFIX}*`);
      if (keys.length > 0) await client.del(...keys);
      client.close();
    },
  },
  {
    name: "postgres",
    url: urlOf("POSTGRES"),
    make: (url) => postgresDriver({ url, prefix: PREFIX }),
    cleanup: dropTables,
  },
  {
    name: "mysql",
    url: urlOf("MYSQL"),
    make: (url) => mysqlDriver({ url, prefix: PREFIX }),
    cleanup: dropTables,
  },
  {
    name: "mariadb",
    url: urlOf("MARIADB"),
    make: (url) => mariadbDriver({ url, prefix: PREFIX }),
    cleanup: dropTables,
  },
  {
    name: "mongodb",
    url: urlOf("MONGODB"),
    make: (url) => mongoDriver({ url, prefix: PREFIX }),
    cleanup: async (url) => {
      const client = new MongoClient(url);
      const db = client.db();
      for (const table of TABLES)
        await db
          .collection(`${PREFIX}${table}`)
          .drop()
          .catch(() => {});
      await client.close();
    },
  },
];

/** For each round, how many of the claims of one id were told they were first. */
async function rounds(stores: readonly ReplayStore[]): Promise<number[]> {
  const winners: number[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    const id = crypto.randomUUID();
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
      await ids.set(id, 1, { ttl });
      return true;
    },
  };
}

const ONCE = Array.from({ length: ROUNDS }, () => 1);

for (const { name, url, make, cleanup } of BACKENDS) {
  if (url === undefined) {
    describe.skip(`replayStore on ${name}: not configured`, () => {
      it(`set BUN_CACHE_TEST_${name.toUpperCase()}_URL to run it`, () => {});
    });
    continue;
  }
  describe(`replayStore on ${name}`, () => {
    const caches = Array.from({ length: CACHES }, () =>
      createCache({ driver: make(url), sweepInterval: 0 }),
    );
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
      const store = replayStore(caches[0]);
      const id = crypto.randomUUID();
      expect(await store.claim(id, 1_000)).toBe(true);
      // A later claim does not put the end off.
      await Bun.sleep(400);
      expect(await store.claim(id, 1_000)).toBe(false);
      await Bun.sleep(900);
      expect(await store.claim(id, 1_000)).toBe(true);
    });
  });
}

describe("replayStore()", () => {
  it("fails instead of letting a replay through while the server is down", async () => {
    const down = memoryDriver();
    down.increment = () => Promise.reject(new Error("down"));
    const cache = createCache({ driver: down, sweepInterval: 0 });
    expect(
      await Promise.resolve(replayStore(cache).claim("id", TTL)).catch(
        () => "failed",
      ),
    ).toBe("failed");
    await cache.close();
  });

  it("is one store for one cache, so a request may pass it twice", () => {
    const [one, other] = [1, 2].map(() =>
      createCache({ driver: memoryDriver(), sweepInterval: 0 }),
    );
    expect(replayStore(one)).toBe(replayStore(one));
    expect(replayStore(one)).not.toBe(replayStore(other)); // control
  });

  it("refuses a cache without increment()", () => {
    for (const cache of [{}, undefined, new Map()])
      expect(() => replayStore(cache as never)).toThrow(TypeError);
  });
});

describe("memoryReplayStore()", () => {
  it("tells one claim of an id that it was first, until its time is over", async () => {
    const store = memoryReplayStore();
    expect(await rounds([store])).toEqual(ONCE);
    const real = performance.now.bind(performance);
    expect(await store.claim("id", 1_000)).toBe(true);
    try {
      performance.now = () => real() + 900;
      expect(await store.claim("id", 1_000)).toBe(false);
      performance.now = () => real() + 1_100;
      expect(await store.claim("id", 1_000)).toBe(true);
    } finally {
      performance.now = real;
    }
  });
});
