/**
 * `AuthModule` in a test built with `@nestjs/testing`:
 * `Test.createTestingModule().compile()`, then
 * `createNestApplication(new BunHttpAdapter())`.
 *
 * ```bash
 * bun 21-auth/testing-module.ts
 * ```
 *
 * Worth knowing:
 *
 * - **The adapter comes last.** `compile()` builds the module before any
 *   adapter exists, and better-auth is mounted when
 *   `createNestApplication(adapter)` gives it one. That is still ahead of
 *   Nest's body parsers, middleware and routes, as under
 *   `NestFactory.create()`: better-auth reads the sign-up's body whole, and
 *   `AuthGuard` finds the session it made.
 * - **`overrideProvider()` and the rest of `@nestjs/testing` work as usual**,
 *   since the module is compiled by Nest's own testing builder.
 * - **No adapter is a `ConfigError` at `init()`**: a testing module that is
 *   initialised on its own (`moduleRef.init()`) is refused with the message a
 *   wrong adapter always gets.
 */
import { BunHttpAdapter } from "@bunnery/nest";
import { Test } from "@nestjs/testing";
import { checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { makeAuth, ORIGIN, PASSWORD } from "./helpers/auth";
import { AppModule } from "./modules/app/app.module";
import "reflect-metadata";

title("AuthModule under Test.createTestingModule()");

/* ------------------------------------------------------------------ */
step("compile first, then the adapter");
const moduleRef = await Test.createTestingModule({
  imports: [AppModule.forRoot(makeAuth())],
}).compile();
const adapter = new BunHttpAdapter();
const app = moduleRef.createNestApplication(adapter, { logger: false });
await app.init();

try {
  const ok = await adapter.fetch(`${ORIGIN}/api/auth/ok`);
  checkEqual("better-auth answers on its base path", await ok.json(), {
    ok: true,
  });

  const signedOut = await adapter.fetch(`${ORIGIN}/me`);
  checkEqual("GET /me signed out: 401", signedOut.status, 401);

  const signUp = await adapter.fetch(`${ORIGIN}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify({
      email: "ada@example.com",
      password: PASSWORD,
      name: "Ada",
    }),
  });
  checkEqual(
    "the sign-up's body reaches better-auth whole",
    signUp.status,
    200,
  );
  const cookie = (signUp.headers.get("set-cookie") ?? "").split(";")[0];

  const me = await adapter.fetch(`${ORIGIN}/me`, { headers: { cookie } });
  const answer = { status: me.status, body: await me.json() };
  show("GET /me signed in", answer);
  checkEqual("AuthGuard finds the session", answer, {
    status: 200,
    body: { email: "ada@example.com" },
  });
} finally {
  await app.close();
}

/* ------------------------------------------------------------------ */
step("a testing module initialised without an adapter");
const bare = await Test.createTestingModule({
  imports: [AppModule.forRoot(makeAuth())],
}).compile();
await checkRejects("refused at init()", () => bare.init(), {
  name: "ConfigError",
  message:
    /^AuthModule\.forRoot\(\): the application must be served by @bunnery\/nest's BunHttpAdapter$/,
});
// Nest 11's close() awaits the failed init() again and rejects with its
// error (Nest 12's resolves): nothing was started, so that is ignored.
await bare.close().catch(() => undefined);

summary();
