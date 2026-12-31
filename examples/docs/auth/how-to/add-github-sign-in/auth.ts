import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { bunSqlAdapter } from "@bunnery/auth/sql";
import { betterAuth } from "better-auth";

const { GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET } = Bun.env;

export const auth = betterAuth({
  baseURL: "http://localhost:3000",
  database: bunSqlAdapter({
    url: "sqlite://auth.sqlite",
    syncSchema: true,
  }),
  socialProviders: {
    github: {
      clientId: GITHUB_CLIENT_ID ?? "replace-me",
      clientSecret: GITHUB_CLIENT_SECRET ?? "replace-me",
    },
  },
  onAPIError: { throw: true },
  advanced: {
    ipAddress: {
      ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER],
    },
  },
});
