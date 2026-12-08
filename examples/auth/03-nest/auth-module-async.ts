/**
 * A better-auth instance built from the application's own providers:
 * `AuthModule.forRootAsync({ imports, inject, useFactory })` from
 * `@kingsleyweb/bun-nest/auth`.
 *
 * ```bash
 * bun 03-nest/auth-module-async.ts
 * ```
 *
 * The same app as `auth-module.ts`, with the instance on the pool of
 * `modules/database`'s `DatabaseService`, a provider Nest creates:
 *
 * - The factory runs while Nest builds the application, so better-auth is
 *   still mounted ahead of Nest's body parsers, middleware and guards.
 * - Two applications in one process each have their own instance and pool.
 * - `app.close()` closes the pool, as Nest closes any provider.
 */
import type { NestApplication } from "@nestjs/core";
import { BunHttpAdapter } from "@kingsleyweb/bun-nest";
import { NestFactory } from "@nestjs/core";
import { cookieOf, jsonPost, ORIGIN, PASSWORD } from "../shared/auth";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { AppModule } from "./modules/app/app.module";
import { DatabaseService } from "./modules/database/database.service";
import "reflect-metadata";

title("AuthModule.forRootAsync(): the instance from an injected pool");

/** A Nest app on a pool of its own, and a `GET` through its adapter. */
async function createApp() {
  const adapter = new BunHttpAdapter(0);
  const app = await NestFactory.create<NestApplication>(
    AppModule.forRootAsync(),
    adapter,
    { logger: false },
  );
  await app.init();
  return {
    app,
    adapter,
    database: app.get(DatabaseService, { strict: false }),
    get: (path: string, cookie: string) =>
      adapter.fetch(`${ORIGIN}${path}`, { headers: { cookie } }),
  };
}

const first = await createApp();
const second = await createApp();
try {
  /* ------------------------------------------------------------------ */
  step("sign up through better-auth's route; the user is in the app's pool");
  const up = await first.adapter.fetch(
    `${ORIGIN}/api/auth/sign-up/email`,
    jsonPost({ email: "ann@example.test", password: PASSWORD, name: "Ann" }),
  );
  checkEqual("better-auth answered, ahead of the guard", up.status, 200);
  const cookie = cookieOf(up);
  const users: { email: string }[] = await first.database
    .pool`SELECT email FROM user`;
  const emails = users.map((user) => user.email);
  show("users in the pool", emails);
  checkEqual("the factory's instance writes to the injected pool", emails, [
    "ann@example.test",
  ]);
  const me: unknown = await (await first.get("/account/me", cookie)).json();
  checkEqual("AuthGuard and @CurrentUser() use it", me, {
    email: "ann@example.test",
    role: "user",
  });

  /* ------------------------------------------------------------------ */
  step("a second application has its own instance: the session is unknown");
  const elsewhere = await second.get("/account/me", cookie);
  show("GET /account/me on the second app", elsewhere.status);
  checkEqual("401", elsewhere.status, 401);

  /* ------------------------------------------------------------------ */
  step("app.close() closes the pool the instance was built on");
  checkEqual("open while the app runs", first.database.closed, false);
  await first.app.close();
  checkEqual("closed with it", first.database.closed, true);
  checkEqual("the second app's is its own", second.database.closed, false);
} finally {
  await first.app.close();
  await second.app.close();
}

summary();
