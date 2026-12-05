import { createCache, redisDriver } from "@kingsleyweb/bun-cache";

const cache = createCache({
  driver: redisDriver({ url: Bun.env.REDIS_URL }),
});

export function report() {
  return cache.getOrSet("report", buildReport, {
    lock: true,
  });
}

async function buildReport() {
  await Bun.sleep(1_000); // the slow work
  return "the sales report";
}
