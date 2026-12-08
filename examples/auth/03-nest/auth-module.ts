/**
 * better-auth on a Nest application: `AuthModule.forRoot({ auth })` from
 * `@kingsleyweb/bun-nest/auth`, `AuthGuard` on every route as `APP_GUARD`,
 * and the decorators. Run through the adapter's `fetch()`, its own pipeline
 * with no socket.
 *
 * ```bash
 * bun 03-nest/auth-module.ts
 * ```
 *
 * The app is in `modules/`, one role per file: `app/` (the root module and a
 * public route) and `accounts/` (the signed-in routes and a service).
 *
 * - `AuthModule.forRoot({ auth })` mounts better-auth on its base path
 *   (`/api/auth`) while Nest builds the app, ahead of Nest's body parsers,
 *   middleware and guards, and provides the instance as `AUTH`
 *   (`@InjectAuth()`). It is global by default.
 * - `AuthGuard` looks the session up once per request: `401` without one,
 *   `403` when `@RequireRoles(...)` names roles the user has none of (the
 *   admin plugin's `user.role`). better-auth's own routes need no exemption.
 * - `@CurrentUser()` and `@Session()` read what the guard found, typed with
 *   `AuthSession<typeof auth>`; on an `@AllowAnonymous()` route they are
 *   `null` without a session.
 */
import type { NestApplication } from "@nestjs/core";
import type { ExampleAuth } from "../shared/auth";
import { BunHttpAdapter } from "@kingsleyweb/bun-nest";
import { NestFactory } from "@nestjs/core";
import { cookieOf, jsonPost, makeAuth, ORIGIN, PASSWORD } from "../shared/auth";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { AppModule } from "./modules/app/app.module";
import "reflect-metadata";

title("AuthModule, AuthGuard and the decorators on a Nest app");

/** A Nest app over `auth` on bun-nest's adapter, and the adapter itself. */
async function createApp(
  auth: ExampleAuth,
  globalGuard = true,
): Promise<{ app: NestApplication; adapter: BunHttpAdapter }> {
  const adapter = new BunHttpAdapter(0);
  const app = await NestFactory.create<NestApplication>(
    AppModule.forRoot(auth, { globalGuard }),
    adapter,
    { logger: false },
  );
  await app.init();
  return { app, adapter };
}

const auth = makeAuth();
const { app, adapter } = await createApp(auth);

/** A `GET` of `path`, with `cookie` when given. */
function get(path: string, cookie?: string): Promise<Response> {
  return adapter.fetch(`${ORIGIN}${path}`, {
    headers: cookie === undefined ? {} : { cookie },
  });
}

try {
  /* ------------------------------------------------------------------ */
  step(
    "no session: the guard answers 401; @AllowAnonymous() lets /health through",
  );
  const anonymous = await get("/account/me");
  show("GET /account/me", anonymous.status);
  checkEqual("401", anonymous.status, 401);
  const health = await get("/health");
  checkEqual("/health is open", health.status, 200);
  checkEqual("@CurrentUser() is null there", await health.json(), {
    up: true,
    signedIn: false,
  });

  /* ------------------------------------------------------------------ */
  step("sign up through better-auth's own route, mounted by AuthModule");
  const up = await adapter.fetch(
    `${ORIGIN}/api/auth/sign-up/email`,
    jsonPost({ email: "ann@example.test", password: PASSWORD, name: "Ann" }),
  );
  checkEqual("better-auth answered, ahead of the guard", up.status, 200);
  const cookie = cookieOf(up);

  const me = await get("/account/me", cookie);
  const meBody: unknown = await me.json();
  show("GET /account/me", meBody);
  checkEqual("200", me.status, 200);
  checkEqual("@CurrentUser(): the user", meBody, {
    email: "ann@example.test",
    role: "user",
  });
  const session = await get("/account/session", cookie);
  const sessionBody = (await session.json()) as { userId?: string };
  check("@Session(): the session", typeof sessionBody.userId === "string");
  checkEqual(
    "/health sees the session",
    await (await get("/health", cookie)).json(),
    { up: true, signedIn: true },
  );

  /* ------------------------------------------------------------------ */
  step('@RequireRoles("admin"): 403 for a user, 200 for an admin');
  const asUser = await get("/account/users", cookie);
  show("GET /account/users as a user", asUser.status);
  checkEqual("403", asUser.status, 403);

  // An admin would use the admin plugin's set-role; the example sets it directly.
  const context = await auth.$context;
  const user =
    await context.internalAdapter.findUserByEmail("ann@example.test");
  await context.internalAdapter.updateUser(user?.user.id ?? "", {
    role: "admin",
  });
  const asAdmin = await get("/account/users", cookie);
  const users: unknown = await asAdmin.json();
  show("GET /account/users as an admin", users);
  checkEqual("200", asAdmin.status, 200);
  checkEqual("@InjectAuth(): the admin plugin's listUsers", users, {
    total: 1,
    emails: ["ann@example.test"],
  });
} finally {
  await app.close();
}

/* -------------------------------------------------------------------- */
step("negative control: without AuthGuard, nothing looks the session up");
// The same app without APP_GUARD: /account/me is not refused, and
// @CurrentUser() throws (a 500), since a request with no lookup is not the
// same as one without a session.
const unguarded = await createApp(makeAuth(), false);
try {
  const response = await unguarded.adapter.fetch(`${ORIGIN}/account/me`);
  show("GET /account/me, unguarded", response.status);
  checkEqual("not a 401: a 500", response.status, 500);
} finally {
  await unguarded.app.close();
}

summary();
