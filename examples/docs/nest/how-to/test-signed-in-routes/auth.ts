import type { AuthSession } from "@bunnery/auth";
import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { bunSqlAdapter } from "@bunnery/auth/sql";
import { betterAuth } from "better-auth";

/** better-auth, with its tables in a database that lives in memory. */
export const auth = betterAuth({
  baseURL: "http://localhost:3000",
  database: bunSqlAdapter({ url: "sqlite://:memory:", syncSchema: true }),
  emailAndPassword: { enabled: true },
  onAPIError: { throw: true },
  advanced: {
    ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] },
  },
});

/** The signed-in person, typed from this setup. */
export type AppUser = AuthSession<typeof auth>["user"];
