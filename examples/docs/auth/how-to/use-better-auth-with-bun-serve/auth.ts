import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { bunSqlAdapter } from "@bunnery/auth/sql";
import { betterAuth } from "better-auth";

export const auth = betterAuth({
  baseURL: "http://127.0.0.1:3000",
  database: bunSqlAdapter({
    url: "sqlite://auth.sqlite",
    syncSchema: true,
  }),
  emailAndPassword: { enabled: true },
  onAPIError: { throw: true },
  advanced: {
    ipAddress: {
      ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER],
    },
  },
});
