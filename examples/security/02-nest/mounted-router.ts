/**
 * `SecurityModule` and a router mounted on the adapter: a @bunnery/common
 * router mounted with `adapter.use(path, router)`, as `BunJobsApiModule` and
 * `jobsUi()` mount theirs.
 *
 * ```bash
 * bun 02-nest/mounted-router.ts
 * ```
 *
 * - Nest's guards never run for a mounted router's routes, so the module's
 *   middleware runs the same route stage for them: the user lists, the limits
 *   keyed on the caller, the CSRF check. Each request is counted once.
 * - Mount the router after `NestFactory.create()`. One mounted earlier would
 *   answer ahead of the module's middleware, so the boot self-test fails and
 *   names its routes.
 */
import { BunRouter } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { AppModule } from "./modules/app.module";
import "reflect-metadata";

title("SecurityModule and a mounted router");

/** A router of the app's own, with a read and a write. */
function reportsRouter(): BunRouter {
  const router = new BunRouter();
  router.get("/daily", (_req, res) => res.json({ report: "daily" }));
  router.post("/export", (_req, res) => res.json({ exported: true }));
  return router;
}

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, { logger: false });
// After create(): the router sits behind the module's middleware.
adapter.use("/reports", reportsRouter());
await app.init();

/** A request from `client`, through the adapter with no socket. */
async function request(
  path: string,
  client: string,
  init: { method?: string; headers?: Record<string, string> } = {},
): Promise<number> {
  const response = await adapter.fetch(path, {
    remoteAddress: client,
    ...init,
  });
  return response.status;
}

try {
  /* ------------------------------------------------------------------ */
  step("a listed user is refused on the mounted router too");
  const mallory = await request("/reports/daily", "198.51.100.20", {
    headers: { "x-user-id": "u_mallory" },
  });
  checkEqual("u_mallory refused", mallory, 403);

  /* ------------------------------------------------------------------ */
  step("the per-user limit counts the mounted router's requests, once each");
  const statuses: number[] = [];
  for (let i = 0; i < 4; i++) {
    statuses.push(
      await request("/reports/daily", "198.51.100.21", {
        headers: { "x-user-id": "u_grace" },
      }),
    );
  }
  show("u_grace, four times", statuses);
  checkEqual("the fourth is 429", statuses, [200, 200, 200, 429]);

  /* ------------------------------------------------------------------ */
  step("the CSRF check: a cross-site POST with a cookie is refused");
  const forged = await request("/reports/export", "198.51.100.22", {
    method: "POST",
    headers: { cookie: "sid=1", "sec-fetch-site": "cross-site" },
  });
  checkEqual("cross-site refused", forged, 403);
  const own = await request("/reports/export", "198.51.100.22", {
    method: "POST",
    headers: { cookie: "sid=1", "sec-fetch-site": "same-origin" },
  });
  checkEqual("same-origin passes", own, 200);
} finally {
  await app.close();
}

/* ------------------------------------------------------------------ */
step("a router mounted before create(): the app does not start");
await checkRejects(
  "init() rejects",
  async () => {
    const early = new BunHttpAdapter();
    early.use("/reports", reportsRouter());
    const unchecked = await NestFactory.create(AppModule, early, {
      logger: false,
      abortOnError: false,
    });
    try {
      await unchecked.init();
    } finally {
      await unchecked.close();
    }
  },
  { message: /mounted before SecurityModule was built/ },
);

summary();
