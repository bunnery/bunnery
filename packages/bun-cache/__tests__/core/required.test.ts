/**
 * `getOrSet` and `wrap` with `required: true` (#1013): the answer is always a
 * value. A negative marker another call stored (`cacheUndefined`) is a miss
 * that the load replaces, fresh or stale, on every path that reads one (the
 * first read, the lock wait, the read after taking the lock); a loader's
 * `undefined` rejects with a `TypeError`; and a joined load led by a call
 * without `required` that answered `undefined` is followed by a load of the
 * call's own. Without `required`, each of these answers `undefined`, which is
 * the negative control the first tests spell out.
 */
import { describe, expect, test } from "bun:test";
import { createDeferred, sleep } from "@kingsleyweb/bun-common";
import { createCache, memoryDriver } from "../../lib/index";
import { makeCache } from "../helpers";

interface Schema {
  [key: `user:${number}`]: { name: string };
}

describe("getOrSet with required: true", () => {
  test("the issue's case: a marker another call stored is a miss, and the load replaces it", async () => {
    const driver = memoryDriver();
    const cache = createCache<Schema>({
      driver,
      cacheUndefined: true,
      sweepInterval: 0,
    });
    expect(await cache.getOrSet("user:3", () => undefined)).toBeUndefined();
    // Without `required` the marker answers, whatever this loader returns.
    expect(
      await cache.getOrSet("user:3", () => ({ name: "Grace" })),
    ).toBeUndefined();
    let loads = 0;
    const user = await cache.getOrSet(
      "user:3",
      () => {
        loads++;
        return { name: "Grace" };
      },
      { required: true },
    );
    expect(user).toEqual({ name: "Grace" });
    expect(loads).toBe(1);
    // The value replaced the marker, for every reader.
    expect(await cache.get("user:3")).toEqual({ name: "Grace" });
    expect(await cache.getOrSet("user:3", () => ({ name: "other" }))).toEqual({
      name: "Grace",
    });
    await cache.close();
  });

  test("a hit on a value is served without loading", async () => {
    const { cache } = makeCache();
    await cache.set("k", "stored");
    let loads = 0;
    const value = await cache.getOrSet(
      "k",
      () => {
        loads++;
        return "loaded";
      },
      { required: true },
    );
    expect(value).toBe("stored");
    expect(loads).toBe(0);
    await cache.close();
  });

  test("a loader that resolves undefined rejects with a TypeError, nothing is stored, and the next call loads again", async () => {
    const { cache } = makeCache({ cacheUndefined: true });
    let loads = 0;
    const loader = (): undefined => {
      loads++;
      return undefined;
    };
    const failing = cache.getOrSet("k", loader, {
      required: true,
    });
    await expect(failing).rejects.toThrow(TypeError);
    await expect(failing).rejects.toThrow(
      'the loader for "k" resolved undefined, but getOrSet was called with required: true',
    );
    await failing.catch(() => {});
    // Not even a marker, though the cache stores them.
    expect(await cache.has("k")).toBe(false);
    await cache.getOrSet("k", loader, { required: true }).catch(() => {});
    expect(loads).toBe(2);
    await cache.close();
  });

  test("every caller sharing the flight gets the TypeError", async () => {
    const { cache } = makeCache();
    const gate = createDeferred<void>();
    const loader = async (): Promise<string> => {
      await gate.promise;
      return undefined as unknown as string;
    };
    const first = cache.getOrSet("k", loader, { required: true });
    const second = cache.getOrSet("k", loader, { required: true });
    gate.resolve();
    const results = await Promise.allSettled([first, second]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    for (const result of results) {
      expect((result as PromiseRejectedResult).reason).toBeInstanceOf(
        TypeError,
      );
    }
    await cache.close();
  });

  test("a stale marker is not served inside staleWhileRevalidate: the call loads", async () => {
    const { cache, clock } = makeCache({ cacheUndefined: true });
    await cache.getOrSet("k", () => undefined, {
      ttl: 1_000,
      staleWhileRevalidate: 10_000,
    });
    clock.advance(2_000);
    // The negative control: without `required` the stale marker serves.
    expect(
      await cache.getOrSet("k", () => "ignored", {
        staleWhileRevalidate: 10_000,
      }),
    ).toBeUndefined();
    // Let the background refresh that stale hit started finish.
    await sleep(5);
    // Its loader ran and stored "ignored": put a stale marker back.
    await cache.delete("k");
    await cache.getOrSet("k", () => undefined, {
      ttl: 1_000,
      staleWhileRevalidate: 10_000,
    });
    clock.advance(2_000);
    let staleHits = 0;
    cache.on("stale-hit", () => {
      staleHits++;
    });
    const value = await cache.getOrSet("k", () => "loaded", {
      required: true,
      staleWhileRevalidate: 10_000,
    });
    expect(value).toBe("loaded");
    expect(staleHits).toBe(0);
    expect(await cache.get("k")).toBe("loaded");
    await cache.close();
  });

  test("a stale value (not a marker) still serves stale-if-error when the loader resolves undefined", async () => {
    const { cache, clock } = makeCache();
    await cache.set("k", "old", { ttl: 1_000, staleIfError: 10_000 });
    clock.advance(2_000);
    const value = await cache.getOrSet(
      "k",
      () => undefined as unknown as string,
      { required: true, staleIfError: 10_000 },
    );
    expect(value).toBe("old");
    await cache.close();
  });

  test("joining a load without required that answers undefined, the call loads once more itself", async () => {
    const { cache } = makeCache();
    const gate = createDeferred<void>();
    const order: string[] = [];
    const plain = cache.getOrSet("k", async () => {
      order.push("plain");
      await gate.promise;
      return undefined;
    });
    // A load is running: the required call joins it without reading.
    const required = cache.getOrSet(
      "k",
      () => {
        order.push("required");
        return "mine";
      },
      { required: true },
    );
    gate.resolve();
    expect(await plain).toBeUndefined();
    expect(await required).toBe("mine");
    expect(order).toEqual(["plain", "required"]);
    await cache.close();
  });

  test("the lock wait does not take another process's marker for the value: it loads its own", async () => {
    const driver = memoryDriver();
    const a = createCache({ driver, cacheUndefined: true, sweepInterval: 0 });
    const b = createCache({ driver, sweepInterval: 0 });
    let misses = 0;
    b.on("miss", () => {
      misses++;
    });
    const gate = createDeferred<void>();
    const holder = a.getOrSet(
      "k",
      async () => {
        await gate.promise;
        return undefined;
      },
      { lock: true },
    );
    await sleep(10);
    const waiter = b.getOrSet("k", async () => "from-b", {
      lock: { wait: { interval: 5, timeout: 2_000 } },
      required: true,
    });
    await sleep(20);
    gate.resolve();
    expect(await holder).toBeUndefined();
    expect(await waiter).toBe("from-b");
    // One pass: the wait went on past the marker, rather than answering it
    // and leaving the second pass to load.
    expect(misses).toBe(1);
    expect(await b.get("k")).toBe("from-b");
    await a.close();
    await b.close();
  });

  test("without required, the same lock wait answers the marker (the negative control)", async () => {
    const driver = memoryDriver();
    const a = createCache({ driver, cacheUndefined: true, sweepInterval: 0 });
    const b = createCache({ driver, sweepInterval: 0 });
    const gate = createDeferred<void>();
    const holder = a.getOrSet(
      "k",
      async () => {
        await gate.promise;
        return undefined;
      },
      { lock: true },
    );
    await sleep(10);
    const waiter = b.getOrSet("k", async () => "from-b", {
      lock: { wait: { interval: 5, timeout: 2_000 } },
    });
    await sleep(20);
    gate.resolve();
    expect(await holder).toBeUndefined();
    expect(await waiter).toBeUndefined();
    await a.close();
    await b.close();
  });

  test("a lock taken after another process stored a marker reads past it and loads", async () => {
    const driver = memoryDriver();
    const a = createCache({ driver, cacheUndefined: true, sweepInterval: 0 });
    const b = createCache({ driver, sweepInterval: 0 });
    await a.getOrSet("k", () => undefined, { lock: true });
    let loads = 0;
    const value = await b.getOrSet(
      "k",
      () => {
        loads++;
        return "from-b";
      },
      { lock: true, required: true },
    );
    expect(value).toBe("from-b");
    expect(loads).toBe(1);
    await a.close();
    await b.close();
  });
});

describe("wrap with required: true", () => {
  test("the wrapped function loads past a marker and rejects on undefined", async () => {
    const cache = createCache<Schema>({
      driver: memoryDriver(),
      cacheUndefined: true,
      sweepInterval: 0,
    });
    await cache.getOrSet("user:1", () => undefined);
    const load = cache.wrap(
      async (id: number) =>
        await Promise.resolve(
          id === 0
            ? (undefined as unknown as { name: string })
            : { name: `user ${id}` },
        ),
      { key: (id) => `user:${id}` as const, required: true },
    );
    expect(await load(1)).toEqual({ name: "user 1" });
    await expect(load(0)).rejects.toThrow(TypeError);
    const loose = cache.wrap(
      async (id: number) => await Promise.resolve({ name: `user ${id}` }),
      { key: (id) => `user:${id}` as const },
    );
    await cache.getOrSet("user:2", () => undefined);
    // The negative control: without `required` the marker answers.
    expect(await loose(2)).toBeUndefined();
    await cache.close();
  });
});
