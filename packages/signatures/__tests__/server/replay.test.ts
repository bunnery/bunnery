/** The replay stores: once per id, for its time; bounded in memory; shared over a cache's counter. */
import type { CounterCache } from "../../lib/server";
import { describe, expect, it } from "bun:test";
import { memoryReplayStore, replayStore } from "../../lib/server";

describe("memoryReplayStore", () => {
  it("accepts an id once while it lives, and again after", async () => {
    const store = memoryReplayStore();
    expect(store.claim("a", 30)).toBe(true);
    expect(store.claim("a", 30)).toBe(false);
    expect(store.claim("b", 30)).toBe(true);
    await Bun.sleep(40);
    expect(store.claim("a", 30)).toBe(true);
  });

  it("refuses to forget a live id when full, and makes room from expired ones", async () => {
    const store = memoryReplayStore({ max: 2 });
    expect(store.claim("long", 60_000)).toBe(true);
    expect(store.claim("short", 10)).toBe(true);
    expect(() => store.claim("third", 10)).toThrow(
      "the replay store is full: 2 ids are still live",
    );
    // Negative control for the sweep: "short" sits behind a live id, and still makes room once expired.
    await Bun.sleep(20);
    expect(store.claim("third", 10)).toBe(true);
    expect(store.claim("long", 10)).toBe(false);
  });

  it("refuses a max that is not a whole number of 1 or more", () => {
    expect(() => memoryReplayStore({ max: 0 })).toThrow(RangeError);
    expect(() => memoryReplayStore({ max: 1.5 })).toThrow(RangeError);
  });
});

/** A counter cache in memory, recording the namespace it was asked for. */
function fakeCache(fail = false) {
  const names: string[] = [];
  const counts = new Map<string, number>();
  const ttls: number[] = [];
  const cache: CounterCache = {
    namespace(name) {
      names.push(name);
      return {
        async increment(key, by = 1, options) {
          if (fail) throw new Error("the cache is down");
          ttls.push(options?.ttl ?? -1);
          const next = (counts.get(key) ?? 0) + by;
          counts.set(key, next);
          return next;
        },
      };
    },
  };
  return { cache, names, ttls };
}

describe("replayStore", () => {
  it("claims through an atomic increment under its own namespace, with the TTL", async () => {
    const { cache, names, ttls } = fakeCache();
    const store = replayStore(cache);
    expect(await store.claim("sig:c:n", 600_000)).toBe(true);
    expect(await store.claim("sig:c:n", 600_000)).toBe(false);
    expect(names).toEqual(["signatures-replay"]);
    expect(ttls).toEqual([600_000, 600_000]);
    // The same cache gives the same store.
    expect(replayStore(cache)).toBe(store);
  });

  it("fails closed: a cache that is down rejects the claim", async () => {
    const store = replayStore(fakeCache(true).cache);
    await expect(Promise.resolve(store.claim("x", 1000))).rejects.toThrow(
      "the cache is down",
    );
  });
});
