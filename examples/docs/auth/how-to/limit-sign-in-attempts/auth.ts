import { DEFAULT_CLIENT_IP_HEADER } from "@kingsleyweb/bun-auth";
import { bunSqlAdapter } from "@kingsleyweb/bun-auth/sql";
import { betterAuth } from "better-auth";

export const auth = betterAuth({
  baseURL: "http://localhost:3000",
  database: bunSqlAdapter({
    url: "sqlite://auth.sqlite",
    syncSchema: true,
  }),
  emailAndPassword: { enabled: true },
  // bun-security counts sign-ins, so better-auth does not.
  rateLimit: { enabled: false },
  onAPIError: { throw: true },
  advanced: {
    ipAddress: {
      ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER],
    },
  },
});
