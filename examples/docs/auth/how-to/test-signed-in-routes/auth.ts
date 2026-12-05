import type { BetterAuthOptions } from "better-auth";
import { DEFAULT_CLIENT_IP_HEADER } from "@kingsleyweb/bun-auth";
import { betterAuth } from "better-auth";

// better-auth, on whichever database it is given.
export function makeAuth(database: BetterAuthOptions["database"]) {
  return betterAuth({
    baseURL: "http://localhost:3000",
    database,
    emailAndPassword: { enabled: true },
    onAPIError: { throw: true },
    advanced: {
      ipAddress: {
        ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER],
      },
    },
  });
}

export type Auth = ReturnType<typeof makeAuth>;
