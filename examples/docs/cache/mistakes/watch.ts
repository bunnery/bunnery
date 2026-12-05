import { createCache, redisDriver } from "@kingsleyweb/bun-cache";

export const cache = createCache({
  driver: redisDriver({ url: Bun.env.REDIS_URL }),
  timeout: 500, // wait at most half a second per call
});

cache.on("error", ({ error }) => {
  console.error("The cache failed:", String(error));
});
