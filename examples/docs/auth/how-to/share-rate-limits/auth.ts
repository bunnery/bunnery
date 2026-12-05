import { DEFAULT_CLIENT_IP_HEADER } from "@kingsleyweb/bun-auth";
import { authRateLimitStorage } from "@kingsleyweb/bun-auth/security";
import { bunSqlAdapter } from "@kingsleyweb/bun-auth/sql";
import { createCache, sqliteDriver } from "@kingsleyweb/bun-cache";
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
