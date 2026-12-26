import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { bunSqlAdapter } from "@bunnery/auth/sql";
import { betterAuth } from "better-auth";
import { magicLink } from "better-auth/plugins";

const env = Bun.env;

export const auth = betterAuth({
  baseURL: "http://localhost:3000",
  database: bunSqlAdapter({
    url: "sqlite://auth.sqlite",
    syncSchema: true,
  }),
  emailAndPassword: { enabled: true, minPasswordLength: 12 },
  socialProviders: {
    github: {
      clientId: env.GITHUB_CLIENT_ID ?? "replace-me",
      clientSecret: env.GITHUB_CLIENT_SECRET ?? "replace-me",
    },
  },
  plugins: [
    magicLink({
      sendMagicLink: async ({ email, url }) => {
        console.log(`To ${email}: ${url}`);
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
