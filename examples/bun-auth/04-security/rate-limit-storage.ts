/**
 * better-auth's own limiter counted on bun-cache, for an app without
 * bun-security: `authRateLimitStorage(cache)` is better-auth's
 * `rateLimit.customStorage`. Run through the adapters' `fetch()`, with no
 * socket.
 *
 * ```bash
 * bun 04-security/rate-limit-storage.ts
 * ```
 *
 * - Every request is one atomic increment of a counter per key and window
 *   in the cache, so instances on one backend (here two better-auth
 *   instances on one cache, as two processes on one Redis would be) share
 *   the count: the third sign-in across them is a `429`.
 * - Windows are fixed and aligned to the clock; the example uses a year, so
 *   no run straddles a window's edge.
 * - The counters live in the cache's `bun-auth-rate-limit` namespace
 *   (`namespace` changes it). A cache whose driver cannot count atomically
 *   is refused with a `ConfigError`.
 */
import { mountAuth } from "@kingsleyweb/bun-auth";
import { authRateLimitStorage } from "@kingsleyweb/bun-auth/security";
import type { Cache } from "@kingsleyweb/bun-cache";
import { createCache, memoryDriver } from "@kingsleyweb/bun-cache";
import { BunHttpAdapter, noopLogger } from "@kingsleyweb/bun-common";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { jsonPost, sharedOptions } from "../shared/auth";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("authRateLimitStorage: better-auth's limiter on bun-cache");

/** A year, in seconds: better-auth's windows are in seconds. */
const YEAR = 31_536_000;

/** One better-auth instance whose limiter counts on `cache`: two sign-ins a window. Answers one sign-in's status. */
function instance(cache: Cache) {
  const auth = betterAuth({
    ...sharedOptions(
      memoryAdapter({
        user: [],
        session: [],
        account: [],
        verification: [],
        rateLimit: [],
      }),
    ),
    rateLimit: {
      enabled: true,
      window: YEAR,
      max: 100,
      customRules: { "/sign-in/email": { window: YEAR, max: 2 } },
      customStorage: authRateLimitStorage(cache),
    },
  });
  const app = new BunHttpAdapter(0, { logger: noopLogger });
  mountAuth(app, auth);
  return async () =>
    (
      await app.fetch("/api/auth/sign-in/email", {
        ...jsonPost({ email: "nobody@example.test", password: "wrong" }),
        remoteAddress: "198.51.100.9",
      })
    ).status;
}

/* ------------------------------------------------------------------ */
step("two instances on one cache share one count");
const cache = createCache({ driver: memoryDriver() });
const first = instance(cache);
const second = instance(cache);
const shared = [await first(), await second(), await first()];
show("first, second, first", shared);
checkEqual("the third sign-in across both is refused", shared, [401, 401, 429]);
checkEqual("and the second instance refuses too", await second(), 429);

/* ------------------------------------------------------------------ */
step("negative control: on two caches each counts alone");
const apart = [
  instance(createCache({ driver: memoryDriver() })),
  instance(createCache({ driver: memoryDriver() })),
];
const statuses = [];
for (const signIn of [...apart, ...apart]) statuses.push(await signIn());
show("first, second, first, second", statuses);
checkEqual("two each: none refused", statuses, [401, 401, 401, 401]);
checkEqual(
  "the first instance's own third is refused",
  await apart[0]?.(),
  429,
);

summary();
