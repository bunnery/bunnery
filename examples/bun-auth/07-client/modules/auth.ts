/**
 * The instance `07-client` serves and generates its route map from: the
 * examples' shared options with the admin plugin, plus better-auth's
 * `open-api` plugin, which documents the instance's own routes. Server code:
 * a browser bundle imports only the generated `auth.gen.ts`.
 */
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { admin } from "better-auth/plugins";
import { openAPI } from "better-auth/plugins/open-api";
import { sharedOptions } from "../../shared/auth";

/** A better-auth instance with the admin and open-api plugins, on a fresh memory database. */
export function makeClientAuth() {
  return betterAuth({
    ...sharedOptions(
      memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    ),
    plugins: [admin(), openAPI()],
  });
}
