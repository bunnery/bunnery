import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { authRateLimitStorage } from "@bunnery/auth/security";
import { bunSqlAdapter } from "@bunnery/auth/sql";
import { createCache, sqliteDriver } from "@bunnery/cache";
import { betterAuth } from "better-auth";

// One cache file, opened by every server on this computer.
const cache = createCache({
  driver: sqliteDriver({ path: "cache.sqlite" }),
});

export const auth = betterAuth({
  baseURL: "http://localhost:3000",
  database: bunSqlAdapter({
    url: "sqlite://auth.sqlite",
    syncSchema: true,
  }),
  emailAndPassword: { enabled: true },
  rateLimit: {
    enabled: true,
    // Three sign-ins an hour from one address.
    customRules: {
      "/sign-in/email": { window: 3600, max: 3 },
    },
    customStorage: authRateLimitStorage(cache),
  },
  onAPIError: { throw: true },
  advanced: {
    ipAddress: {
      ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER],
    },
  },
});
