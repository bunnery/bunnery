import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { bunSqlAdapter } from "@bunnery/auth/sql";
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";

export const auth = betterAuth({
  baseURL: "http://localhost:3000",
  database: bunSqlAdapter({
    url: "sqlite://auth.sqlite",
    syncSchema: true,
  }),
  emailAndPassword: { enabled: true },
  plugins: [
    passkey({
      // The name the phone or laptop shows when it asks.
      rpName: "My App",
      // The domain the passkey belongs to.
      rpID: "localhost",
    }),
  ],
  onAPIError: { throw: true },
  advanced: {
    ipAddress: {
      ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER],
    },
  },
});
