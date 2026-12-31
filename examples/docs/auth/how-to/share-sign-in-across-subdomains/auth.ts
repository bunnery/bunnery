import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { bunSqlAdapter } from "@bunnery/auth/sql";
import { betterAuth } from "better-auth";

// The parent domain every subdomain shares.
const domain = Bun.env.COOKIE_DOMAIN ?? "example.com";

export const auth = betterAuth({
  baseURL: Bun.env.BETTER_AUTH_URL ?? "http://localhost:3000",
  database: bunSqlAdapter({
    url: "sqlite://auth.sqlite",
    syncSchema: true,
  }),
  emailAndPassword: { enabled: true },
  // The pages that may call better-auth with cookies.
  trustedOrigins: ["https://app.example.com", "https://admin.example.com"],
  onAPIError: { throw: true },
  advanced: {
    crossSubDomainCookies: { enabled: true, domain },
    ipAddress: {
      ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER],
    },
  },
});
