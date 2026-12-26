import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { bunSqlAdapter } from "@bunnery/auth/sql";
import { betterAuth } from "better-auth";
import { captcha } from "better-auth/plugins";

// Before: better-auth's captcha plugin asks for a
// Turnstile token on every sign-in.
export const auth = betterAuth({
  baseURL: "http://localhost:3000",
  database: bunSqlAdapter({
    url: "sqlite://auth.sqlite",
    syncSchema: true,
  }),
  emailAndPassword: { enabled: true },
  plugins: [
    captcha({
      provider: "cloudflare-turnstile",
      secretKey: Bun.env.TURNSTILE_SECRET ?? "replace-me",
      endpoints: ["/sign-in/email"],
    }),
  ],
  onAPIError: { throw: true },
  advanced: {
    ipAddress: {
      ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER],
    },
  },
});
