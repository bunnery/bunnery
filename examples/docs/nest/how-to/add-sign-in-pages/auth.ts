import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

/** better-auth, as you would write it anyway. */
export function createAuth() {
  return betterAuth({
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
    onAPIError: { throw: true },
    advanced: {
      ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] },
    },
  });
}

/** Your instance's type, for the controller's user. */
export type AppAuth = ReturnType<typeof createAuth>;
