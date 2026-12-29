/**
 * `SecurityModule` in a test built with `@nestjs/testing`:
 * `Test.createTestingModule().compile()`, then
 * `createNestApplication(new BunHttpAdapter())`.
 *
 * ```bash
 * bun 02-nest/testing-module.ts
 * ```
 *
 * - **The adapter comes last.** `compile()` builds the module before any
 *   adapter exists; the module installs its stages when
 *   `createNestApplication(adapter)` gives it one. That is still ahead of
 *   Nest's body parsers, middleware and routes, so the app behaves as under
 *   `NestFactory.create()`: the same answers, the same security headers.
 * - **No adapter is a `ConfigError` at `init()`**: a testing module that is
 *   initialised on its own (`moduleRef.init()`), or given Nest's Express
 *   adapter, is refused with the message a wrong adapter always gets.
 */
import { BunHttpAdapter } from "@bunnery/nest";
import { Test } from "@nestjs/testing";
import { checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { AppModule } from "./modules/app.module";
import "reflect-metadata";

title("SecurityModule under Test.createTestingModule()");

/** A request from `client`, through the adapter with no socket. */
async function request(
  adapter: BunHttpAdapter,
  path: string,
  client: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; nosniff: string | null; body: string }> {
  const response = await adapter.fetch(path, {
    remoteAddress: client,
    headers,
  });
  return {
    status: response.status,
    nosniff: response.headers.get("x-content-type-options"),
    body: await response.text(),
  };
}

/* ------------------------------------------------------------------ */
step("compile first, then the adapter");
const moduleRef = await Test.createTestingModule({
  imports: [AppModule],
}).compile();
const adapter = new BunHttpAdapter();
const app = moduleRef.createNestApplication(adapter, { logger: false });
await app.init();

try {
  const home = await request(adapter, "/", "198.51.100.10");
  show("GET /", home);
  checkEqual(
    "200, with the module's security headers on a Nest route",
    [home.status, home.body, home.nosniff],
    [200, "home", "nosniff"],
  );

  const early = await request(adapter, "/", "203.0.113.7");
  checkEqual(
    "the early stage refuses a listed address before Nest",
    [early.status, (JSON.parse(early.body) as { code: string }).code],
    [403, "blocked"],
  );

  const mallory = await request(adapter, "/", "198.51.100.10", {
    "x-user-id": "u_mallory",
  });
  checkEqual("the route stage refuses a listed user", mallory.status, 403);
} finally {
  await app.close();
}

/* ------------------------------------------------------------------ */
step("a testing module initialised without an adapter");
const bare = await Test.createTestingModule({ imports: [AppModule] }).compile();
await checkRejects("refused at init()", () => bare.init(), {
  name: "ConfigError",
  message:
    /^SecurityModule needs @bunnery\/nest's BunHttpAdapter as the application's HTTP adapter$/,
});
// Nest 11's close() awaits the failed init() again and rejects with its
// error (Nest 12's resolves): nothing was started, so that is ignored.
await bare.close().catch(() => undefined);

/* ------------------------------------------------------------------ */
step("a testing application on Nest's Express adapter");
const { ExpressAdapter } = await import("@nestjs/platform-express");
const onExpress = await Test.createTestingModule({
  imports: [AppModule],
}).compile();
const expressApp = onExpress.createNestApplication(new ExpressAdapter(), {
  logger: false,
});
await checkRejects("refused at init()", () => expressApp.init(), {
  name: "ConfigError",
  message: /BunHttpAdapter/,
});
// Nest 11's close() awaits the failed init() again and rejects with its
// error (Nest 12's resolves): nothing was started, so that is ignored.
await expressApp.close().catch(() => undefined);

summary();
