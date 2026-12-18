/**
 * `flush()` with a background sync already in progress: the sync took what
 * was waiting when it started, so what was added since must go in one more
 * before `flush()` resolves. Joining the sync in progress instead resolved
 * with this engine's latest offences, hybrid counts or bans unsent, so a
 * caller that flushed and then read the store (another engine, a test, a
 * last write at `close()`) saw them missing.
 *
 * Each case holds the background call in the store until the second write
 * is made, then releases it and flushes: the store must hold both.
 */
import { describe, expect, it } from "bun:test";
import { memoryThrottleStore } from "@bunnery/common";
import type { ThrottleStore } from "@bunnery/common";
import { createCache, memoryDriver } from "@bunnery/cache";
import { createSecurity } from "../../lib/index";
import type { SecurityPolicy, SharedStateStore } from "../../lib/index";
import { cacheStore, hybridThrottleStore } from "../../lib/stores/index";
import { facts } from "../helpers";
import { FLEET_SECRET, quiet } from "./fleet";

/** A gate a store call waits at, and a signal that the call reached it. */
function gate() {
  let open = false;
  const opened = Promise.withResolvers<void>();
  const reached = Promise.withResolvers<void>();
  return {
    /** Waits while the gate is shut, signalling that a call reached it. */
    pass: async (): Promise<void> => {
      if (open) return;
      reached.resolve();
      await opened.promise;
    },
    /** Resolves once a call waits at the gate. */
    reached: reached.promise,
    /** Lets the calls through, now and from now on. */
    open: (): void => {
      open = true;
      opened.resolve();
    },
  };
}

/** A shared store on @bunnery/cache's memory driver, background work every 10 ms. */
function sharedStore(): SharedStateStore {
  const driver = memoryDriver();
  return cacheStore(createCache({ driver }), {
    bus: driver,
    timeout: "5s",
    syncInterval: "10ms",
    pollInterval: "1h",
    reconcileInterval: "1h",
    logger: quiet,
  });
}

describe("flush() while a background sync is in progress", () => {
  it("offence scores: the offence scored after the sync started is written before flush() resolves", async () => {
    const inner = sharedStore();
    const held = gate();
    const store: SharedStateStore = {
      ...inner,
      getMany: async (keys) => {
        if (keys.some((key) => key.startsWith("scores:"))) await held.pass();
        return inner.getMany(keys);
      },
    };
    const policy: SecurityPolicy = {
      ladder: {
        steps: [{ score: 100, action: "ban", duration: "1h" }],
        weights: { "probe.hit": 4 },
      },
    };
    const security = createSecurity({
      policy,
      store,
      secret: FLEET_SECRET,
      logger: quiet,
    });
    try {
      await security.ready();
      const client = facts({ client: "198.51.100.60" });
      await security.signal(client, "probe.hit");
      // The background sync has taken the first offence, and waits.
      await held.reached;
      await security.signal(client, "probe.hit");
      const flushed = security.flush();
      held.open();
      await flushed;
      // Both offences, decayed by the milliseconds since (a half-life of 1 h).
      const stored = (await inner.get("scores:198.51.100.60")) as { v: number };
      expect(stored.v).toBeCloseTo(8, 2);
      expect(security.status().state.store?.pendingScores).toBe(0);
    } finally {
      security.close();
      await security.flush();
      await inner.close();
    }
  });

  it("bans: one recorded while the last was announced is written before flush() resolves", async () => {
    const inner = sharedStore();
    const held = gate();
    const store: SharedStateStore = {
      ...inner,
      notify: async () => {
        await held.pass();
        await inner.notify?.();
      },
    };
    const a = createSecurity({
      policy: {},
      store,
      secret: FLEET_SECRET,
      logger: quiet,
    });
    try {
      await a.ready();
      a.ban({ ip: "203.0.113.61", reason: "first" });
      // The first ban is written, and its announcement waits.
      await held.reached;
      a.ban({ ip: "203.0.113.62", reason: "second" });
      const flushed = a.flush();
      held.open();
      await flushed;
      expect(a.status().state.store?.pendingBans).toBe(0);
      // An engine started now loads both from the store.
      const b = createSecurity({
        policy: {},
        store: inner,
        secret: FLEET_SECRET,
        logger: quiet,
      });
      await b.ready();
      expect(
        b
          .bans()
          .map((ban) => ban.id)
          .sort(),
      ).toEqual(["ip:203.0.113.61", "ip:203.0.113.62"]);
      b.close();
      await b.flush();
    } finally {
      a.close();
      await a.flush();
      await inner.close();
    }
  });
});

describe("hybridThrottleStore: flush() and close() while a sync is in progress", () => {
  /** A shared throttle store whose increments wait at `held`. */
  const gated = (held: ReturnType<typeof gate>) => {
    const inner = memoryThrottleStore();
    const shared: ThrottleStore = {
      name: "gated",
      increment: async (key, cost, ttl) => {
        await held.pass();
        return inner.increment(key, cost, ttl);
      },
      get: (key) => inner.get(key),
    };
    return { inner, shared };
  };

  for (const end of ["flush", "close"] as const) {
    it(`${end}() sends a count made after the sync started`, async () => {
      const held = gate();
      const { inner, shared } = gated(held);
      const hybrid = hybridThrottleStore(shared, {
        syncInterval: "10ms",
        logger: quiet,
      });
      try {
        hybrid.increment("k", 1, 60_000);
        // The timer's sync is sending the first unit, and waits.
        await held.reached;
        hybrid.increment("k", 1, 60_000);
        const ended = hybrid[end]();
        held.open();
        await ended;
        expect(inner.get("k")).toBe(2);
      } finally {
        await hybrid.close();
      }
    });
  }
});
