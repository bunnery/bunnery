/**
 * `@kingsleyweb/bun-auth/client`: a typed client for the app's better-auth
 * routes, on `@kingsleyweb/bun-client` (an optional peer this entry needs),
 * typed by the route map `bun-client generate` writes from the app's own
 * `auth` (`docs/plans/bun-auth/README.md` §7).
 *
 * ```ts
 * import { createAuthClient } from "@kingsleyweb/bun-auth/client";
 * import { manifest, type Routes } from "./auth.gen";
 *
 * const authClient = createAuthClient<Routes>({ baseUrl: "/api/auth", manifest });
 * ```
 *
 * The package's one browser entry (plan §11): ESM, named exports, nothing
 * run at load, and no `node:*`, `bun` or better-auth module in its import
 * graph.
 */
export { createAuthClient } from "./client";
export type { AuthClientOptions, AuthRoutes } from "./client";
