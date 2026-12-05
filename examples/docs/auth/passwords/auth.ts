import { bunPassword } from "@kingsleyweb/bun-auth/password";
import { bunSqlAdapter } from "@kingsleyweb/bun-auth/sql";
import { betterAuth } from "better-auth";

export const auth = betterAuth({
  baseURL: "http://localhost:3000",
  database: bunSqlAdapter({
    url: "sqlite://auth.sqlite",
    syncSchema: true,
  }),
  emailAndPassword: {
    enabled: true,
    password: bunPassword({
      onLegacyHash: async ({ rehash }) => {
        console.log("Old hash: storing it again");
        await rehash();
      },
    }),
  },
});
