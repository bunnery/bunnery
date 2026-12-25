/**
 * `idempotency()` on each driver with locks: one run per key and its
 * replay, twenty concurrent duplicates running once, and, on a server
 * driver, a duplicate sent from a second process running nowhere. The
 * server backends skip visibly without their `BUN_CACHE_TEST_*_URL`, and
 * each run deletes exactly the keys or tables it created.
 */
import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { BunRouter, createDeferred } from "@bunnery/common";
import type { CacheDriver } from "../../lib/index";
import {
  createCache,
  fileDriver,
  memoryDriver,
  postgresDriver,
  redisDriver,
  sqliteDriver,
} from "../../lib/index";
import { idempotency } from "../../lib/http/index";
import {
  deleteRedisPrefix,
  dropTables,
  HOOK_TIMEOUT_MS,
  redisBackend,
  runPrefix,
  sqlBackends,
} from "../drivers/backends";

const dir = mkdtempSync(join(tmpdir(), "bun-cache-idem-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const redis = redisBackend();
const postgres = sqlBackends().find((backend) => backend.name === "postgres")!;
const redisPrefix = runPrefix("idem");
const postgresPrefix = runPrefix("idem_");

interface Backend {
  /** The title. */
  name: string;
  /** Builds a driver, `undefined` when the backend is not configured. */
  make: (() => CacheDriver) | undefined;
  /** The variable that configures it, for a server. */
  variable?: string;
  /** Starts the second process, for a server. */
  child?: [kind: string, url: string, prefix: string];
}

const backends: Backend[] = [
  { name: "memory", make: () => memoryDriver() },
  { name: "file", make: () => fileDriver({ root: join(dir, "file") }) },
  {
    name: "sqlite",
    make: () => sqliteDriver({ path: join(dir, "cache.sqlite") }),
  },
  {
    name: "redis",
    variable: redis.variable,
    make:
      redis.url === undefined
        ? undefined
        : () => redisDriver({ url: redis.url!, prefix: redisPrefix }),
    child:
      redis.url === undefined ? undefined : ["redis", redis.url, redisPrefix],
  },
  {
    name: "postgres",
    variable: postgres.variable,
    make:
      postgres.url === undefined
        ? undefined
        : () => postgresDriver({ url: postgres.url!, prefix: postgresPrefix }),
    child:
      postgres.url === undefined
        ? undefined
        : ["postgres", postgres.url, postgresPrefix],
  },
];

afterAll(async () => {
  if (redis.url !== undefined) {
    await deleteRedisPrefix(redis.url, redisPrefix);
  }
  if (postgres.url !== undefined) {
    await dropTables(postgres, postgresPrefix);
  }
}, HOOK_TIMEOUT_MS);

for (const backend of backends) {
  const make = backend.make;
  if (make === undefined) {
    describe.skip(`idempotency() on ${backend.name}: ${backend.variable} not set`, () => {
      test("skipped", () => {});
    });
    continue;
  }
  describe(`idempotency() on ${backend.name}`, () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const cache = createCache({ driver: make(), sweepInterval: 0 });
    warn.mockRestore();
    afterAll(async () => {
      await cache.close();
    }, HOOK_TIMEOUT_MS);
    const keyed = (key: string) => ({
      method: "POST",
      headers: { "idempotency-key": key, "content-type": "application/json" },
      body: "{}",
    });

    test("one run, then a replay", async () => {
      const router = new BunRouter();
      let runs = 0;
      router.post(
        "/pay",
        idempotency(cache, { scope: () => "alice" }),
        (_req, res) => {
          runs++;
          res.status(201).json({ runs });
        },
      );
      const key = `once-${Bun.randomUUIDv7()}`;
      const first = await router.fetch("/pay", keyed(key));
      expect(first.status).toBe(201);
      await Bun.sleep(100);
      const replay = await router.fetch("/pay", keyed(key));
      expect(replay.headers.get("idempotent-replayed")).toBe("true");
      expect(await replay.json()).toEqual({ runs: 1 });
      expect(runs).toBe(1);
    });

    test("twenty concurrent duplicates run once", async () => {
      const router = new BunRouter();
      const gate = createDeferred<void>();
      let runs = 0;
      router.post(
        "/pay",
        idempotency(cache, { scope: () => "alice" }),
        async (_req, res) => {
          runs++;
          await gate.promise;
          res.status(201).send("done");
        },
      );
      const key = `burst-${Bun.randomUUIDv7()}`;
      const all = Array.from({ length: 20 }, () =>
        router.fetch("/pay", keyed(key)),
      );
      await Bun.sleep(300);
      gate.resolve();
      const statuses = (await Promise.all(all)).map((r) => r.status);
      expect(statuses.filter((s) => s === 201)).toHaveLength(1);
      expect(statuses.filter((s) => s === 409)).toHaveLength(19);
      expect(runs).toBe(1);
    });

    const child = backend.child;
    if (child !== undefined) {
      test("a duplicate from a second process runs nowhere", async () => {
        const key = `xproc-${Bun.randomUUIDv7()}`;
        const router = new BunRouter();
        let ran = false;
        router.post(
          "/pay",
          idempotency(cache, { scope: "global", fingerprint: false }),
          async (_req, res) => {
            ran = true;
            await Bun.sleep(400);
            res.status(201).send("done");
          },
        );
        const proc = Bun.spawn(
          [
            process.execPath,
            new URL("idempotency-child.ts", import.meta.url).pathname,
            ...child,
            key,
          ],
          { stdout: "pipe", stderr: "ignore" },
        );
        const mine = await router.fetch("/pay", {
          method: "POST",
          headers: { "idempotency-key": key },
          body: "{}",
        });
        const theirs = JSON.parse(await new Response(proc.stdout).text()) as {
          status: number;
          ran: boolean;
          replayed: boolean;
        };
        expect(await proc.exited).toBe(0);
        expect([ran, theirs.ran].filter(Boolean)).toHaveLength(1);
        // The process that did not run got the in-flight 409 when the two
        // overlapped, or a replay of the 201 when the child started late
        // (a busy machine can take longer than the 400 ms handler to spawn
        // it): either way the operation ran once, in one process.
        const other = ran
          ? { status: theirs.status, replayed: theirs.replayed }
          : {
              status: mine.status,
              replayed: mine.headers.get("idempotent-replayed") === "true",
            };
        expect([ran ? mine.status : theirs.status]).toEqual([201]);
        expect(
          other.status === 409 || (other.status === 201 && other.replayed),
          `the duplicate got ${other.status}, replayed ${other.replayed}`,
        ).toBe(true);
      }, 20_000);
    }
  });
}
