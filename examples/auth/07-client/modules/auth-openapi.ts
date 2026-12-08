/**
 * The module `bun-client generate --module` reads: the instance's OpenAPI
 * document, from better-auth's `open-api` plugin.
 *
 * ```bash
 * bun run gen:client     # rewrites 07-client/modules/auth.gen.ts
 * bun run check:client   # the same with --check: exit 1 when it is stale
 * ```
 */
import { makeClientAuth } from "./auth";

/** Builds the document `generate --module` reads: `{ openapi }`. */
export default async function authOpenApi() {
  return { openapi: await makeClientAuth().api.generateOpenAPISchema() };
}
