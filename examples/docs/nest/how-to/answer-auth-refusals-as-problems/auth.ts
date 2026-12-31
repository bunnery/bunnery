import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { bunSqlAdapter } from "@bunnery/auth/sql";
import { betterAuth } from "better-auth";
import { admin } from "better-auth/plugins";

/** Who becomes an admin on signing up: one address, from the environment. */
const adminEmail = Bun.env.ADMIN_EMAIL ?? "admin@example.com";

export const auth = betterAuth({
  baseURL: "http://localhost:3000",
  database: bunSqlAdapter({ url: "sqlite://:memory:", syncSchema: true }),
  emailAndPassword: { enabled: true },
  plugins: [admin()],
  onAPIError: { throw: true },
  advanced: {
    ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] },
  },
  databaseHooks: {
    user: {
      create: {
        before: (user) => {
          const role = user.email === adminEmail ? "admin" : "user";
          return Promise.resolve({ data: { ...user, role } });
        },
      },
    },
  },
});
