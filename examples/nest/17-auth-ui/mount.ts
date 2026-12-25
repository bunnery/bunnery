/**
 * The sign-in pages in a NestJS application: `authUi()` from
 * `@bunnery/ui/auth`, mounted on @bunnery/nest's `BunHttpAdapter` beside
 * the better-auth instance `AuthModule` serves.
 *
 * ```bash
 * bun 17-auth-ui/mount.ts
 * ```
 *
 * There is no Nest module for the pages: they are a @bunnery/common
 * router, mounted on the adapter as the jobs UI is.
 *
 * Worth knowing:
 *
 * - **Hand the pages the instance `AuthModule` holds.**
 *   `app.get<ExampleAuth>(AUTH)` answers with it once `NestFactory.create`
 *   has resolved; the pages show only what it serves.
 * - **Mount them with `adapter.use(ui.basePath, ui.router)`**, before
 *   `init()` or `listen()`, like any adapter middleware.
 * - **Below Nest's pipeline.** Like better-auth's own routes, the pages are
 *   not controllers: guards and `setGlobalPrefix` do not apply to them,
 *   which is what a sign-in page needs (nobody is signed in yet).
 * - **Send people to them with `ui.links`.** `ui.links.signIn("/account")`
 *   is the sign-in page with the page to come back to; the other UIs take
 *   `ui.unauthorized` as their `unauthorized` option, which sends a browser
 *   there on a `401`.
 * - **Never under better-auth's base path**: `authUi()` refuses it, since
 *   better-auth answers every path there.
 */
import type { NestApplication } from "@nestjs/core";
import type { ExampleAuth } from "./helpers/auth";
import { noopLogger } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/nest";
import { AUTH } from "@bunnery/nest/auth";
import { authUi } from "@bunnery/ui/auth";
import { NestFactory } from "@nestjs/core";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { makeAuth, ORIGIN, PASSWORD } from "./helpers/auth";
import { AppModule } from "./modules/app/app.module";
import "reflect-metadata";

title("The sign-in pages in a NestJS application");

/* ------------------------------------------------------------------ */
step("AuthModule mounts better-auth; authUi() mounts the pages beside it");
const adapter = new BunHttpAdapter(0);
const app = await NestFactory.create<NestApplication>(
  AppModule.forRoot(makeAuth()),
  adapter,
  { logger: false },
);
// The app's controllers move under /api; better-auth's routes and the
// pages stay where they are mounted.
app.setGlobalPrefix("api", { exclude: ["auth/{*rest}"] });
const ui = authUi({
  auth: app.get<ExampleAuth>(AUTH),
  basePath: "/auth",
  afterSignIn: "/account",
  brand: { name: "Example" },
  logger: noopLogger,
});
adapter.use(ui.basePath, ui.router);
await app.init();

/** A request to the app, with `cookie` when given. */
function get(path: string, cookie?: string): Promise<Response> {
  return adapter.fetch(`${ORIGIN}${path}`, {
    headers: cookie === undefined ? {} : { cookie },
  });
}

try {
  /* ---------------------------------------------------------------- */
  step("the sign-in page: its shell, under a strict CSP, for anyone");
  const page = await get("/auth/sign-in");
  show("GET /auth/sign-in", {
    status: page.status,
    type: page.headers.get("content-type"),
  });
  checkEqual("200", page.status, 200);
  check(
    "an HTML page",
    page.headers.get("content-type")?.startsWith("text/html") === true,
  );
  const csp = page.headers.get("content-security-policy") ?? "";
  check(
    "scripts only from the page's own origin, with a nonce",
    /script-src 'self' 'nonce-/.test(csp),
  );
  check(
    "the global prefix did not move it",
    (await get("/api/auth/sign-in")).status !== 200,
  );

  /* ---------------------------------------------------------------- */
  step("config.json: what the instance serves, as the pages read it");
  const config = (await (await get("/auth/config.json")).json()) as {
    description: { authBase: string; signIn: { email: boolean } };
  };
  show("description.authBase", config.description.authBase);
  checkEqual(
    "better-auth's base path",
    config.description.authBase,
    "/api/auth",
  );
  checkEqual(
    "e-mail and password sign-in shows",
    config.description.signIn.email,
    true,
  );

  /* ---------------------------------------------------------------- */
  step("the app's own route answers 401; ui.links names the way back");
  const anonymous = await get("/api/account");
  show("GET /api/account", anonymous.status);
  checkEqual("AuthGuard: 401", anonymous.status, 401);
  const signIn = ui.links.signIn("/account");
  show('ui.links.signIn("/account")', signIn);
  checkEqual(
    "the sign-in page, returning to /account",
    signIn,
    "/auth/sign-in?returnTo=%2Faccount",
  );
  checkEqual("it is served", (await get(signIn)).status, 200);
  show("ui.unauthorized", ui.unauthorized);
  checkEqual("the other UIs' unauthorized option", ui.unauthorized, {
    redirectTo: "/auth/sign-in",
    returnParam: "returnTo",
  });

  /* ---------------------------------------------------------------- */
  step("signed up through better-auth, the guard lets the person in");
  const up = await adapter.fetch(`${ORIGIN}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify({
      email: "ann@example.test",
      password: PASSWORD,
      name: "Ann",
    }),
  });
  checkEqual("better-auth answered", up.status, 200);
  const cookie = up.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
  const me = await get("/api/account", cookie);
  checkEqual("200 with the session", me.status, 200);
  checkEqual("the signed-in user", await me.json(), {
    email: "ann@example.test",
  });
} finally {
  await app.close();
}

/* -------------------------------------------------------------------- */
step("negative control: the pages under better-auth's base path are refused");
let refused = "";
try {
  const pages = authUi({ auth: makeAuth(), basePath: "/api/auth/pages" });
  await pages.description;
} catch (error) {
  refused = (error as Error).message;
}
show('authUi({ basePath: "/api/auth/pages" })', refused);
check("refused, naming better-auth's base path", refused.includes("/api/auth"));

summary();
