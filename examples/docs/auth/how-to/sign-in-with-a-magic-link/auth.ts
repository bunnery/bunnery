import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { bunSqlAdapter } from "@bunnery/auth/sql";
import { betterAuth } from "better-auth";
import { magicLink } from "better-auth/plugins";
import { sendMail } from "./mail";

export const auth = betterAuth({
  baseURL: "http://localhost:3000",
  database: bunSqlAdapter({
    url: "sqlite://auth.sqlite",
    syncSchema: true,
  }),
  plugins: [
    magicLink({
      expiresIn: 600, // seconds: the link works for 10 minutes
      sendMagicLink: async ({ email, url }) => {
        await sendMail(email, url);
      },
    }),
  ],
  onAPIError: { throw: true },
  advanced: {
    ipAddress: {
      ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER],
    },
  },
});
