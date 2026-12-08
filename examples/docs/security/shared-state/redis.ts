import { createCache, redisDriver } from "@bunnery/cache";
import { createSecurity } from "@bunnery/security";
import { cacheStore } from "@bunnery/security/stores";

const cache = createCache({
  driver: redisDriver({ url: Bun.env.REDIS_URL }),
});

export const security = createSecurity({
  policy: {
    limits: [{ id: "visits", limit: 3, window: "1m" }],
  },
  store: cacheStore(cache),
  secret: Bun.env.SECURITY_SECRET,
});

await security.ready();
