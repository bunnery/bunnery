/**
 * `--with cache`: an app with a cache, made and run as a user runs it.
 *
 * ```bash
 * bun 03-modules/cache.ts
 * EXAMPLE_REDIS_URL=redis://127.0.0.1:6379/13 bun 03-modules/cache.ts   # the Redis part too
 * ```
 *
 * - **What it adds**: `src/cache.ts` (a cache from `createCache()`, and
 *   `GET /squares/:n`, which answers from it through `getOrSet`),
 *   `test/cache.test.ts`, the @bunnery/cache dependency and the `CACHE_URL`
 *   setting.
 * - **The app answers**: the first `GET /squares/12` works the answer out;
 *   the second answers from the cache, the same `computedAt`. A number the
 *   route refuses is a `400`.
 * - **`CACHE_URL`**: unset, each process caches in its own memory, emptied on
 *   a restart (the negative control: a new `computedAt`). Set to a Redis URL
 *   (`EXAMPLE_REDIS_URL`), the cache outlives the process: a restarted app
 *   answers with the value the first one stored. Without the variable that
 *   part is skipped, and says so.
 * - The app is made in a temporary folder with this repository's packages
 *   linked in (nothing is installed), and removed at the end.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { makeApp } from "../shared/app";

title("--with cache: a cache, and a route answering from it");

const app = await makeApp({ modules: ["cache"] });
const plain = await makeApp();

/** What `GET /squares/:n` answers. */
interface Square {
  n: number;
  square: number;
  computedAt: string;
}

try {
  step("what it adds to the app");
  const manifest = JSON.parse(
    readFileSync(join(app.dir, "package.json"), "utf8"),
  ) as { dependencies: Record<string, string> };
  check(
    "src/cache.ts and its test",
    ["src/cache.ts", "test/cache.test.ts"].every((path) =>
      existsSync(join(app.dir, path)),
    ),
  );
  check(
    "the @bunnery/cache dependency",
    "@bunnery/cache" in manifest.dependencies,
  );
  check(
    "CACHE_URL, documented in a Cache section",
    /# ── \d+\. Cache [\s\S]*\nCACHE_URL=\n/.test(
      readFileSync(join(app.dir, ".env.example"), "utf8"),
    ),
  );
  check(
    "negative control: an app made without it has none of that",
    !existsSync(join(plain.dir, "src/cache.ts")) &&
      !readFileSync(join(plain.dir, ".env.example"), "utf8").includes(
        "CACHE_URL",
      ),
  );

  step("the second answer comes from the cache");
  const running = await app.start();
  const first = (await (await running.fetch("/squares/12")).json()) as Square;
  show("first", first);
  checkEqual("worked out", [first.n, first.square], [12, 144]);
  await Bun.sleep(5);
  const second = (await (await running.fetch("/squares/12")).json()) as Square;
  checkEqual("the same answer, computedAt included", second, first);
  checkEqual(
    "a number the route refuses: 400",
    (await running.fetch("/squares/-3")).status,
    400,
  );
  await running.stop();

  step("negative control: with CACHE_URL unset, a restart empties the cache");
  const again = await app.start();
  const fresh = (await (await again.fetch("/squares/12")).json()) as Square;
  check("a new computedAt", fresh.computedAt !== first.computedAt, fresh);
  await again.stop();

  step("CACHE_URL set to Redis: the cache outlives the process");
  const redis = process.env.EXAMPLE_REDIS_URL;
  if (!redis) {
    show(
      "skipped: set EXAMPLE_REDIS_URL (a Redis database for examples) to run it",
    );
  } else {
    // A number of this run's own, so no earlier run's entry answers; it
    // expires with the cache's TTL, a minute.
    const n = 100_000 + Math.floor(Math.random() * 900_000);
    const one = await app.start({ CACHE_URL: redis });
    const stored = (await (await one.fetch(`/squares/${n}`)).json()) as Square;
    await one.stop();
    const two = await app.start({ CACHE_URL: redis });
    checkEqual(
      "the restarted app answers with what the first one stored",
      (await (await two.fetch(`/squares/${n}`)).json()) as Square,
      stored,
    );
    await two.stop();
  }
} finally {
  app.remove();
  plain.remove();
}

summary();
