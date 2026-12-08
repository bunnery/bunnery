/**
 * The better-auth instance most examples share: email and password, the admin
 * plugin (for `user.role`), on better-auth's memory adapter so nothing needs a
 * server, with the two settings @bunnery/auth recommends (`onAPIError.throw`, and
 * the client's address read from @bunnery/auth's header). `06-sql` swaps the
 * database for @bunnery/sql's.
 */
import type { BetterAuthOptions } from "better-auth";
import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { admin } from "better-auth/plugins";

/** The origin the examples' instances are configured for and trust. */
export const ORIGIN = "http://localhost:3000";

/** A password better-auth's default rules accept. */
export const PASSWORD = "a long enough passphrase";

/** A secret for the examples only; an app reads its own from the environment. */
export const SECRET = "examples-only-secret-change-me-0123456789";

/** better-auth's options the examples share, over `database`. */
export function sharedOptions(database: BetterAuthOptions["database"]) {
  return {
    baseURL: ORIGIN,
    secret: SECRET,
    database,
    emailAndPassword: { enabled: true },
    logger: { disabled: true },
    // @bunnery/auth's recommendations (its README, "The recommended configuration").
    onAPIError: { throw: true },
    advanced: { ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] } },
  } satisfies BetterAuthOptions;
}

/** A better-auth instance with the admin plugin, on a fresh memory database unless one is given. */
export function makeAuth(
  database: BetterAuthOptions["database"] = memoryAdapter({
    user: [],
    session: [],
    account: [],
    verification: [],
  }),
) {
  return betterAuth({
    ...sharedOptions(database),
    plugins: [admin()],
  });
}

/** The shared instance's type, for `AuthRequest<ExampleAuth>`. */
export type ExampleAuth = ReturnType<typeof makeAuth>;

/** The `Cookie` header a browser would send back after `response`. */
export function cookieOf(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
}

/** A JSON `POST` init, from the origin better-auth trusts. */
export function jsonPost(body: unknown, headers: Record<string, string> = {}) {
  return {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  } satisfies RequestInit;
}
