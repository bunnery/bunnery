import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { bunSqlAdapter } from "@bunnery/auth/sql";
import { betterAuth } from "better-auth";
import { sendMail } from "./mail";

export const auth = betterAuth({
  baseURL: "http://localhost:3000",
  database: bunSqlAdapter({
    url: "sqlite://auth.sqlite",
    syncSchema: true,
  }),
  emailAndPassword: {
    enabled: true,
    resetPasswordTokenExpiresIn: 3600, // seconds
    sendResetPassword: async ({ user, url }) => {
      await sendMail(user.email, url);
    },
  },
  // @bunnery/security counts the requests instead.
  rateLimit: { enabled: false },
  onAPIError: { throw: true },
  advanced: {
    ipAddress: {
      ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER],
    },
  },
});
