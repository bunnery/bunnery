/**
 * The driver's default operation timeout (#1012): with no `timeout` on the
 * cache, an operation is bounded by the driver's
 * `capabilities.defaultTimeout`, which the networked drivers set to 2 s and
 * the in-process ones leave unset. The cache's own `timeout` wins, `0`
 * included (none at all), and the default leaves the sweeper and `clear()`
 * alone.
 */
import { describe, expect, test } from "bun:test";
import type { CacheDriver, CacheEventMap } from "../../lib/index";
import {
  azureBlobDriver,
  CacheDriverError,
  createCache,
  fileDriver,
  mariadbDriver,
  memoryDriver,
  mongoDriver,
  mysqlDriver,
  postgresDriver,
  redisDriver,
  redundant,
  s3Driver,
  sqliteDriver,
} from "../../lib/index";
import { faulty } from "../../lib/testing/index";

/** A memory driver whose operations take `hangMs`, declaring `defaultTimeout` (or none, with `undefined`). */
function slowDriver(
  hangMs: number,
  defaultTimeout: number | undefined,
): CacheDriver {
  const inner = memoryDriver();
  const driver = faulty(inner, { hangMs });
  Object.defineProperty(driver, "capabilities", {
    get: () => ({
      ...inner.capabilities,
      ...(defaultTimeout === undefined ? {} : { defaultTimeout }),
    }),
  });
  return driver;
}

/** How long `fn` takes, in ms. */
async function timed(fn: () => Promise<unknown>): Promise<number> {
  const started = performance.now();
  await fn();
  return performance.now() - started;
}

describe("the driver's default timeout (#1012)", () => {
  test("bounds an operation when the cache sets no timeout, as a failure like any other", async () => {
    const cache = createCache({
      driver: slowDriver(300, 30),
      sweepInterval: 0,
    });
    const errors: CacheEventMap["error"][] = [];
    cache.on("error", (event) => {
      errors.push(event);
    });
    expect(await timed(async () => await cache.get("k"))).toBeLessThan(200);
    expect(errors).toHaveLength(1);
    const error = errors[0]!.error as CacheDriverError;
    expect(error).toBeInstanceOf(CacheDriverError);
    expect(String((error.cause as Error).message)).toBe(
      "the get operation timed out after 30 ms (the \"faulty(memory)\" driver's default; set the cache's timeout to change it, 0 for none)",
    );
    await cache.close();
  });

  test("a getOrSet against a driver that hangs answers within about two defaults (its read, its write)", async () => {
    const cache = createCache({
      driver: slowDriver(400, 40),
      sweepInterval: 0,
    });
    const took = await timed(async () => {
      expect(await cache.getOrSet("k", () => "loaded")).toBe("loaded");
    });
    expect(took).toBeLessThan(300);
    await cache.close();
  });

  test("the negative control: a driver that declares none waits for the operation", async () => {
    const cache = createCache({
      driver: slowDriver(150, undefined),
      sweepInterval: 0,
    });
    await cache.set("k", "v");
    expect(await cache.get("k")).toBe("v");
    expect(
      await timed(async () => await cache.get("k")),
    ).toBeGreaterThanOrEqual(140);
    await cache.close();
  });

  test("the cache's timeout wins over the default, up or down", async () => {
    const longer = createCache({
      driver: slowDriver(100, 30),
      sweepInterval: 0,
      timeout: 1_000,
    });
    await longer.set("k", "v");
    // 100 ms past the default of 30: the cache's 1 s lets it through.
    expect(await longer.get("k")).toBe("v");
    await longer.close();

    const shorter = createCache({
      driver: slowDriver(300, 1_000),
      sweepInterval: 0,
      timeout: 20,
    });
    expect(await timed(async () => await shorter.get("k"))).toBeLessThan(200);
    await shorter.close();
  });

  test("timeout: 0 turns the default off", async () => {
    const cache = createCache({
      driver: slowDriver(100, 20),
      sweepInterval: 0,
      timeout: 0,
    });
    const errors: unknown[] = [];
    cache.on("error", (event) => {
      errors.push(event);
    });
    await cache.set("k", "v");
    expect(await cache.get("k")).toBe("v");
    expect(errors).toEqual([]);
    await cache.close();
  });

  test("clear() is not bounded by the default, only by the cache's own timeout", async () => {
    const unbounded = createCache({
      driver: slowDriver(100, 20),
      sweepInterval: 0,
    });
    const errors: CacheEventMap["error"][] = [];
    unbounded.on("error", (event) => {
      errors.push(event);
    });
    await unbounded.clear();
    expect(errors).toEqual([]);
    await unbounded.close();

    const bounded = createCache({
      driver: slowDriver(100, 20),
      sweepInterval: 0,
      timeout: 20,
    });
    const boundedErrors: CacheEventMap["error"][] = [];
    bounded.on("error", (event) => {
      boundedErrors.push(event);
    });
    await bounded.clear();
    expect(boundedErrors).toHaveLength(1);
    expect((boundedErrors[0]!.error as CacheDriverError).op).toBe("clear");
    await bounded.close();
  });

  test("the sweeper's passes are not bounded by the default", async () => {
    const inner = memoryDriver();
    let sweeps = 0;
    const driver = new Proxy(inner, {
      get(target, property) {
        if (property === "capabilities") {
          return { ...target.capabilities, defaultTimeout: 20 };
        }
        if (property === "sweep") {
          return async (now: number, limit: number) => {
            await Bun.sleep(100);
            sweeps++;
            return (await target.sweep?.(now, limit)) ?? 0;
          };
        }
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const cache = createCache({ driver, sweepInterval: 30 });
    const errors: CacheEventMap["error"][] = [];
    cache.on("error", (event) => {
      errors.push(event);
    });
    await Bun.sleep(300);
    expect(sweeps).toBeGreaterThanOrEqual(1);
    expect(errors).toEqual([]);
    await cache.close();
  });

  test("the networked drivers declare 2 s; memory, file, SQLite and redundant() none", async () => {
    const networked: CacheDriver[] = [
      redisDriver({ url: "redis://127.0.0.1:1" }),
      postgresDriver({ url: "postgres://u:p@127.0.0.1:1/db" }),
      mysqlDriver({ url: "mysql://u:p@127.0.0.1:1/db" }),
      mariadbDriver({ url: "mariadb://u:p@127.0.0.1:1/db" }),
      mongoDriver({ url: "mongodb://127.0.0.1:1/db" }),
      s3Driver({ url: "s3://key:secret@127.0.0.1:1/bucket?scheme=http" }),
      azureBlobDriver({
        url: "azure://account:a2V5@127.0.0.1:1/account/container?scheme=http",
      }),
    ];
    for (const driver of networked) {
      expect([driver.name, driver.capabilities.defaultTimeout]).toEqual([
        driver.name,
        2_000,
      ]);
    }
    const dir = `${process.env.TMPDIR ?? "/tmp"}/bun-cache-default-timeout-${process.pid}`;
    const local: CacheDriver[] = [
      memoryDriver(),
      fileDriver({ root: dir }),
      sqliteDriver({ path: ":memory:" }),
      redundant([memoryDriver(), memoryDriver()]),
    ];
    for (const driver of local) {
      expect([driver.name, driver.capabilities.defaultTimeout]).toEqual([
        driver.name,
        undefined,
      ]);
    }
    for (const driver of [...networked, ...local]) {
      await driver.close();
    }
  });

  test("an unreachable Redis costs a get about the default, not the driver's 5 s connect wait", async () => {
    const cache = createCache({
      driver: redisDriver({ url: "redis://127.0.0.1:1" }),
      sweepInterval: 0,
    });
    const took = await timed(async () => {
      expect(await cache.get("k")).toBeUndefined();
    });
    expect(took).toBeGreaterThanOrEqual(1_900);
    expect(took).toBeLessThan(3_500);
    await cache.close();
  }, 15_000);
});
