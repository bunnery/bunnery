import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { sessionFactors } from "@bunnery/auth/security";
import { bunSqlAdapter } from "@bunnery/auth/sql";
import { betterAuth } from "better-auth";
import { admin, twoFactor } from "better-auth/plugins";

export const auth = betterAuth({
  appName: "My App",
  baseURL: "http://localhost:3000",
  database: bunSqlAdapter({
    url: "sqlite://auth.sqlite",
    syncSchema: true,
  }),
  emailAndPassword: { enabled: true },
  // sessionFactors records how each session was made.
  plugins: [admin(), twoFactor(), sessionFactors()],
  onAPIError: { throw: true },
  advanced: {
    ipAddress: {
      ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER],
    },
  },
});
