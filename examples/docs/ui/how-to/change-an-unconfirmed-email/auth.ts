import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

export const auth = betterAuth({
  baseURL: "http://localhost:3000",
  // Make your own: openssl rand -base64 32
  secret: Bun.env.BETTER_AUTH_SECRET ?? "change-me-to-a-long-random-secret",
  database: memoryAdapter({
    user: [],
    session: [],
    account: [],
    verification: [],
  }),
  emailAndPassword: { enabled: true },
  // No e-mail sender at all.
  user: {
    changeEmail: {
      enabled: true,
      // An address nobody confirmed changes at once, with no e-mail.
      updateEmailWithoutVerification: true,
    },
  },
  onAPIError: { throw: true },
  advanced: { ipAddress: { ipAddressHeaders: ["x-bun-auth-client-ip"] } },
});
