import type { OpenApiResult } from "@bunnery/common/lib/docs";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { ADMIN_PATHS } from "./admin/admin.service";
import { createApp } from "./app";

/**
 * Where the routes the typed client leaves out begin: the consoles and their
 * APIs (each console has a client of its own), the sign-in pages, and the
 * routes the security console's step-up page calls.
 */
const LEFT_OUT = [
  `${ADMIN_PATHS.signIn}/`,
  "/admin/",
  "/api/auth-step-up/",
] as const;

/**
 * The app's routes as an OpenAPI document, for `bun run gen:client`: every
 * route but the admin ones, which would otherwise put a few hundred
 * operations in `src/client/api.gen.ts`.
 *
 * (@bunnery/common has no way yet to leave a mounted router out of the
 * documents: https://github.com/bunnery/bunnery/issues/1435. Once it has,
 * the consoles' routers are mounted that way and this file goes.)
 */
export async function documents(): Promise<OpenApiResult> {
  const app = await createApp();
  try {
    return generateOpenApi(app.router, {
      title: "API",
      version: "1",
      filter: (route) =>
        !LEFT_OUT.some((start) => route.path.startsWith(start)),
    });
  } finally {
    await app.close();
  }
}
