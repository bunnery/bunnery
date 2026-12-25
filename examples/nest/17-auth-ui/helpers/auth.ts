/**
 * The example's better-auth instance: e-mail and password on a fresh memory
 * database, with @bunnery/auth's recommended options.
 */
import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

/** The origin the instance is configured for and trusts. */
export const ORIGIN = "http://localhost:3000";

/** A password better-auth's default rules accept. */
export const PASSWORD = "a long enough passphrase";

/** A better-auth instance on a fresh memory database. */
export function makeAuth() {
  return betterAuth({
    baseURL: ORIGIN,
    // An app reads its own secret from the environment.
    secret: "examples-only-secret-change-me-0123456789",
    database: memoryAdapter({
      user: [],
      session: [],
      account: [],
      verification: [],
    }),
    emailAndPassword: { enabled: true },
    logger: { disabled: true },
    onAPIError: { throw: true },
    advanced: { ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] } },
  });
}

/** The instance's type, for `app.get<ExampleAuth>(AUTH)`. */
export type ExampleAuth = ReturnType<typeof makeAuth>;
