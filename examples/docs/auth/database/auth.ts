import { bunSqlAdapter } from "@bunnery/auth/sql";
import { betterAuth } from "better-auth";

export const database = bunSqlAdapter({
  url: "sqlite://auth.sqlite",
});

export const auth = betterAuth({
  baseURL: "http://localhost:3000",
  database,
  emailAndPassword: { enabled: true },
});
