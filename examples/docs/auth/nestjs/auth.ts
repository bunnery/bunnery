import type { SQL } from "bun";
import { DEFAULT_CLIENT_IP_HEADER } from "@kingsleyweb/bun-auth";
import { bunSqlAdapter } from "@kingsleyweb/bun-auth/sql";
import { betterAuth } from "better-auth";

/** better-auth on the app's own database connection. */
export function createAuth(sql: SQL) {
  return betterAuth({
    baseURL: "http://localhost:3000",
    database: bunSqlAdapter({ sql, syncSchema: true }),
    emailAndPassword: { enabled: true },
    onAPIError: { throw: true },
    advanced: {
      ipAddress: {
        ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER],
      },
    },
  });
}
