/**
 * The OpenAPI document of a better-auth instance, for
 * `bun-client generate --module`: the source of `__tests__/client/routes.gen.ts`,
 * the route map the `./client` tests type `createAuthClient` with (plan §7).
 *
 * ```bash
 * bun run gen:client     # rewrites __tests__/client/routes.gen.ts
 * bun run check:client   # the same with --check: exit 1 when it is stale
 * ```
 *
 * The instance is the tests' plugin set (`__tests__/helpers.ts`'s
 * `makeAuth()`: email and password, admin, organization) plus better-auth's
 * `open-api` plugin, which builds the document. An app writes the same
 * module over its own `auth`. A better-auth upgrade that changes a route, a
 * schema or a status makes the map stale, and `check:client` (and
 * `__tests__/client/routesGen.test.ts`) fails until it is regenerated.
 *
 * Not shipped (`files` is `dts` and `lib`), and not browser code: it loads
 * better-auth's server.
 */
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { admin, organization } from "better-auth/plugins";
import { openAPI } from "better-auth/plugins/open-api";

/** Builds the document `generate --module` reads: `{ openapi }`. */
export default async function routesOpenApi() {
  const auth = betterAuth({
    // Neither reaches the routes: the document's paths are relative to the
    // base path, and its `servers` is not read by the generator.
    baseURL: "http://localhost",
    secret: "x".repeat(40),
    database: memoryAdapter({}),
    emailAndPassword: { enabled: true },
    logger: { disabled: true },
    plugins: [admin(), organization(), openAPI()],
  });
  return { openapi: await auth.api.generateOpenAPISchema() };
}
