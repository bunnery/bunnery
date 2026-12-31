import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { bunSqlAdapter } from "@bunnery/auth/sql";
import { betterAuth } from "better-auth";

const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = Bun.env;

export const auth = betterAuth({
  baseURL: "http://localhost:3000",
  database: bunSqlAdapter({
    url: "sqlite://auth.sqlite",
    syncSchema: true,
  }),
  socialProviders: {
    google: {
      clientId: GOOGLE_CLIENT_ID ?? "replace-me",
      clientSecret: GOOGLE_CLIENT_SECRET ?? "replace-me",
    },
  },
  onAPIError: { throw: true },
  advanced: {
    ipAddress: {
      ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER],
    },
  },
});
