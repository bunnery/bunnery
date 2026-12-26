/** The `cache` module: a cache on @bunnery/cache, and a route that answers from it. */
import type { Installer } from "../installer";

/** The setting that says where cached values are kept. */
export const CACHE_URL = "CACHE_URL";

/** @bunnery/cache: a cache, in memory or on Redis, and `GET /squares/:n` answering from it. */
export const cacheModule: Installer = (selection) => {
  const nest = selection.base === "nest";
  return {
    templates: [nest ? "modules-nest/cache" : "modules/cache"],
    dependencies: ["@bunnery/cache"],
    snippets: {
      imports: [
        nest
          ? 'import { AppCacheModule } from "./cache/cache.module";'
          : 'import { installCache } from "./cache";',
      ],
      install: [nest ? "AppCacheModule," : "await installCache(app);"],
      env: [`${CACHE_URL}: z.string().min(1).optional(),`],
    },
    env: {
      title: "Cache",
      keys: [
        {
          name: CACHE_URL,
          description:
            "Where cached values are kept (src/cache.ts). Unset, in this process's memory: each process has its own, emptied on a restart.\nA Redis URL keeps them on Redis, shared by every process of the app.",
          requirement: {
            kind: "optional-off",
            unset: "values are cached in memory",
          },
          values: "a redis:// or rediss:// URL",
          example: "redis://127.0.0.1:6379",
        },
      ],
    },
    packages: [
      "**@bunnery/cache**: a cache for values and whole responses, with stampede protection (https://bunnery.kingsleyweb.net/cache/).",
    ],
    layout: [
      nest
        ? "`src/cache/`: `AppCacheModule` on @bunnery/nest's `BunCacheModule` (the cache, injected with `@InjectCache()`), and `GET /squares/:n`, which answers from it."
        : "`src/cache.ts`: the cache, and `GET /squares/:n`, which answers from it.",
    ],
    rules: [
      "**Load through `cache.getOrSet(key, loader)`**, not a `get` then a `set`: the loader then runs once however many requests miss together. A key names everything the value depends on (`square:12`).",
    ],
    nextSteps: [
      "Values are cached in memory until CACHE_URL in .env names a Redis server.",
    ],
  };
};
