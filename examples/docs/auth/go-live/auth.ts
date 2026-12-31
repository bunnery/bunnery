import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { bunSqlAdapter } from "@bunnery/auth/sql";
import { betterAuth } from "better-auth";

const { BETTER_AUTH_SECRET, DATABASE_URL } = Bun.env;
if (!BETTER_AUTH_SECRET || !DATABASE_URL) {
  throw new Error("Set BETTER_AUTH_SECRET and DATABASE_URL");
}

export const auth = betterAuth({
  // 1. The secret, from the environment.
  secret: BETTER_AUTH_SECRET,
  // 2. The real address, with https.
  baseURL: "https://example.com",
  // 3. Other addresses your pages are served from.
  trustedOrigins: ["https://app.example.com"],
  // 4. A database server, its tables made before deploy.
  database: bunSqlAdapter({ url: DATABASE_URL }),
  emailAndPassword: { enabled: true },
  // 5. One limiter: @bunnery/security counts sign-ins.
  rateLimit: { enabled: false },
  // 6. Errors to your handlers, failed links to your page.
  onAPIError: { throw: true, errorURL: "/sign-in-error" },
  // 7. Each visitor's address, as @bunnery/auth passes it.
  advanced: {
    ipAddress: {
      ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER],
    },
  },
});
