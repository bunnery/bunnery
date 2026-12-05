import { bunSqlAdapter } from "@kingsleyweb/bun-auth/sql";
import { betterAuth } from "better-auth";
import { admin } from "better-auth/plugins";

export const database = bunSqlAdapter({
  url: "sqlite://auth.sqlite",
});

export const auth = betterAuth({
  baseURL: "http://localhost:3000",
  database,
  emailAndPassword: { enabled: true },
  plugins: [admin()],
});
