/**
 * `cacheLockOf`, the internal lock seam `idempotency()` claims keys with: a
 * cache view's keys locked through its driver, stored as the cache stores
 * them, renewed by the owner's re-acquire, and a driver failure answered
 * `undefined` (thrown by a strict cache), never mistaken for "held".
 */
import { describe, expect, test } from "bun:test";
import type { Cache, CacheDriver } from "../../lib/index";
import { createCache, memoryDriver } from "../../lib/index";
import { cacheLockOf } from "../../lib/core/cache";
import { faulty } from "../../lib/testing/index";
import { KEY_A } from "./encryptionHelpers";

/** A driver that records the keys its lock calls see. */
function recording(): { driver: CacheDriver; seen: string[] } {
  const inner = memoryDriver();
  const seen: string[] = [];
  // `faulty` with no faults: a plain object over the driver, to override on.
  const driver: CacheDriver = Object.assign(faulty(inner), {
    acquireLock: async (
      ns: string,
      key: string,
      owner: string,
      ttlMs: number,
    ): Promise<boolean> => {
      seen.push(`${ns}|${key}`);
      return await inner.acquireLock!(ns, key, owner, ttlMs);
    },
  });
  return { driver, seen };
}

describe("cacheLockOf", () => {
  test("takes, refuses, renews and releases a key of the view's namespace", async () => {
    const cache = createCache({ driver: memoryDriver(), sweepInterval: 0 });
    const lock = cacheLockOf(cache.namespace("idem"))!;
    expect(await lock.acquire("k", "a", 30_000)).toBe(true);
    expect(await lock.acquire("k", "b", 30_000)).toBe(false);
    // The owner's re-acquire is a renewal.
    expect(await lock.acquire("k", "a", 30_000)).toBe(true);
    expect(await lock.release("k", "b")).toBe(false);
    expect(await lock.release("k", "a")).toBe(true);
    expect(await lock.acquire("k", "b", 30_000)).toBe(true);
  });

  test("keeps namespaces apart", async () => {
    const cache = createCache({ driver: memoryDriver(), sweepInterval: 0 });
    const one = cacheLockOf(cache.namespace("one"))!;
    const two = cacheLockOf(cache.namespace("two"))!;
    expect(await one.acquire("k", "a", 30_000)).toBe(true);
    expect(await two.acquire("k", "b", 30_000)).toBe(true);
  });

  test("locks the stored key: hashed under encrypt.hashNames", async () => {
    const { driver, seen } = recording();
    const plain = createCache({ driver, sweepInterval: 0 });
    await cacheLockOf(plain.namespace("idem"))!.acquire("user-key", "o", 1000);
    const hashed = createCache({
      driver,
      sweepInterval: 0,
      encrypt: {
        keys: [{ id: "k1", key: KEY_A }],
        hashNames: { key: KEY_A },
      },
    });
    await cacheLockOf(hashed.namespace("idem"))!.acquire("user-key", "o", 1000);
    expect(seen[0]).toBe("cache:idem|user-key");
    expect(seen[1]).not.toContain("user-key");
    expect(seen[1]).not.toContain("idem");
  });

  test("answers undefined for a driver that cannot lock, and for a hand-made Cache", () => {
    // Cloudflare KV's capabilities: eventually consistent, so no lock.
    const inner = memoryDriver();
    const lockless = faulty(inner);
    Object.defineProperty(lockless, "capabilities", {
      value: { ...inner.capabilities, lock: false },
    });
    const cache = createCache({ driver: lockless, sweepInterval: 0 });
    expect(cacheLockOf(cache.namespace("idem"))).toBeUndefined();
    // The control: the same driver with its lock.
    expect(
      cacheLockOf(createCache({ driver: inner, sweepInterval: 0 })),
    ).toBeDefined();
    const handMade = {} as Cache;
    expect(cacheLockOf(handMade)).toBeUndefined();
  });

  test("a driver failure is undefined, never 'held', and a strict cache throws", async () => {
    const driver = faulty(memoryDriver(), { failOn: ["acquireLock"] });
    const errors: unknown[] = [];
    const cache = createCache({ driver, sweepInterval: 0, logger: () => {} });
    cache.on("error", (event) => errors.push(event.error));
    const lock = cacheLockOf(cache)!;
    expect(await lock.acquire("k", "a", 1000)).toBeUndefined();
    expect(errors).toHaveLength(1);
    const strict = createCache({
      driver,
      sweepInterval: 0,
      strict: true,
      logger: () => {},
    });
    await expect(cacheLockOf(strict)!.acquire("k", "a", 1000)).rejects.toThrow(
      "acquireLock",
    );
  });
});
