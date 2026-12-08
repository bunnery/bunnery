/**
 * `authRateLimitStorage` (plan §8.4): better-auth's own limiter counted on a
 * bun-cache `Cache`. Two better-auth instances on one cache share one count,
 * as two processes on one backend would; on two caches they do not.
 */
import { describe, expect, it } from "bun:test";
import { BunHttpAdapter, ConfigError } from "@kingsleyweb/bun-common";
import {
  createCache,
  fromSimpleDriver,
  memoryDriver,
} from "@kingsleyweb/bun-cache";
import { mountAuth } from "../../lib";
import {
  authRateLimitStorage,
  DEFAULT_RATE_LIMIT_NAMESPACE,
} from "../../lib/security";
import { jsonPost } from "../helpers";
import { makeAuthWithDb } from "./fixtures";

/**
 * A window of a year, in seconds: windows are fixed and aligned to the
 * clock, so a test counting in a one-minute window could straddle its edge
 * and start again from zero; a year's edge is never inside a test.
 */
const YEAR = 31_536_000;

/** An adapter serving a better-auth instance whose limiter counts on `cache`: two sign-ins a minute. */
function instance(cache: ReturnType<typeof createCache>) {
  const { auth } = makeAuthWithDb({
    rateLimit: {
      enabled: true,
      window: YEAR,
      max: 100,
      customRules: { "/sign-in/email": { window: YEAR, max: 2 } },
      customStorage: authRateLimitStorage(cache),
    },
  });
  const app = new BunHttpAdapter(0, { logger: () => {} });
  mountAuth(app, auth, { warn: false });
  return async () =>
    (
      await app.fetch("/api/auth/sign-in/email", {
        ...jsonPost({
          email: "nobody@example.test",
          password: "wrong password",
        }),
        remoteAddress: "198.51.100.9",
      })
    ).status;
}

describe("authRateLimitStorage", () => {
  it("consume(): counts per key and window, refuses past max with the seconds left in the window", async () => {
    const storage = authRateLimitStorage(
      createCache({ driver: memoryDriver() }),
    );
    const rule = { window: YEAR, max: 2 };
    const answers = [];
    for (let i = 0; i < 3; i++)
      answers.push(await storage.consume("ip|/sign-in", rule));
    expect(answers.slice(0, 2)).toEqual([
      { allowed: true, retryAfter: null },
      { allowed: true, retryAfter: null },
    ]);
    expect(answers[2]?.allowed).toBe(false);
    expect(answers[2]?.retryAfter).toBeGreaterThanOrEqual(1);
    expect(answers[2]?.retryAfter).toBeLessThanOrEqual(YEAR);
    // Another key, and the same key under another window length, count apart.
    expect(await storage.consume("other", rule)).toEqual({
      allowed: true,
      retryAfter: null,
    });
    expect(
      await storage.consume("ip|/sign-in", { window: 2 * YEAR, max: 2 }),
    ).toEqual({
      allowed: true,
      retryAfter: null,
    });
    await expect(storage.consume("k", { window: 0, max: 1 })).rejects.toThrow(
      RangeError,
    );
  });

  it("better-auth's limiter on it: two instances on one cache share the count, and the third sign-in is a 429", async () => {
    const cache = createCache({ driver: memoryDriver() });
    const first = instance(cache);
    const second = instance(cache);
    expect([await first(), await second(), await first()]).toEqual([
      401, 401, 429,
    ]);
    expect(await second()).toBe(429);
  }, 30_000);

  it("negative control: on two caches each instance counts alone", async () => {
    const first = instance(createCache({ driver: memoryDriver() }));
    const second = instance(createCache({ driver: memoryDriver() }));
    expect([
      await first(),
      await second(),
      await first(),
      await second(),
    ]).toEqual([401, 401, 401, 401]);
    expect(await first()).toBe(429);
  }, 30_000);

  it("keeps its counters in their own namespace of the cache", async () => {
    const cache = createCache({ driver: memoryDriver() });
    await authRateLimitStorage(cache).consume("key", { window: YEAR, max: 5 });
    await authRateLimitStorage(cache, { namespace: "elsewhere" }).consume(
      "key",
      { window: YEAR, max: 5 },
    );
    expect(DEFAULT_RATE_LIMIT_NAMESPACE).toBe("bun-auth-rate-limit");
    // A second storage on the default namespace sees the first one's count.
    const shared = authRateLimitStorage(cache);
    const answers = [];
    for (let i = 0; i < 5; i++)
      answers.push(
        (await shared.consume("key", { window: YEAR, max: 5 })).allowed,
      );
    expect(answers).toEqual([true, true, true, true, false]);
  });

  it("refuses a cache that cannot count atomically, what is not a cache, and an empty namespace", () => {
    const map = new Map<string, unknown>();
    const simple = createCache({
      driver: fromSimpleDriver({
        name: "map",
        get: async (ns, key) => map.get(`${ns}\n${key}`) as never,
        set: async (ns, entry) => {
          map.set(`${ns}\n${entry.key}`, entry);
        },
        delete: async (ns, key) => map.delete(`${ns}\n${key}`),
      }),
    });
    expect(() => authRateLimitStorage(simple)).toThrow(/no atomic increment/);
    expect(() => authRateLimitStorage({})).toThrow(ConfigError);
    expect(() => authRateLimitStorage(null as never)).toThrow(ConfigError);
    expect(() =>
      authRateLimitStorage(createCache({ driver: memoryDriver() }), {
        namespace: "",
      }),
    ).toThrow(ConfigError);
  });
});
