/**
 * How `AuthGuard` refuses: Nest's own body, or the Problem Details body of
 * @bunnery/auth's `requireSession()`.
 *
 * ```bash
 * bun 21-auth/refusals.ts
 * ```
 *
 * Worth knowing:
 *
 * - **The default is Nest's.** Without a session `AuthGuard` throws an
 *   `UnauthorizedException`, which Nest answers with
 *   `{ message, error, statusCode }` as `application/json`; without a role
 *   `@RequireRoles()` asks for, a `ForbiddenException`.
 * - **`refusals: "problem"`** answers what `requireSession()` answers on a
 *   @bunnery/common app: the same `401` and `403`, as
 *   `application/problem+json` with `Cache-Control: no-store`, and a body
 *   whose `code` a client acts on. So a Nest app and a @bunnery/common one
 *   can share one client.
 * - **Filters still see it.** The guard throws the same exceptions either
 *   way, carrying the Problem body with `"problem"`, so an exception filter
 *   of your own still catches them.
 */
import type { NestApplication } from "@nestjs/core";
import { requireSession } from "@bunnery/auth";
import { BunRouter, noopLogger } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { makeAuth, ORIGIN, PASSWORD } from "./helpers/auth";
import { AppModule } from "./modules/app/app.module";
import "reflect-metadata";

title("How AuthGuard refuses");

/** Status, type and body of a `GET` of `path` on `fetch`, with `cookie` when given. */
async function answerOf(
  fetch: (url: string, init: RequestInit) => Promise<Response>,
  path: string,
  cookie?: string,
): Promise<{ status: number; type: string | null; body: unknown }> {
  const response = await fetch(`${ORIGIN}${path}`, {
    headers: cookie === undefined ? {} : { cookie },
  });
  return {
    status: response.status,
    type: response.headers.get("content-type"),
    body: await response.json(),
  };
}

/** A Nest app over a fresh instance, refusing as `refusals` says. */
async function appWith(refusals?: "nest" | "problem") {
  const auth = makeAuth();
  const adapter = new BunHttpAdapter(0);
  const app = await NestFactory.create<NestApplication>(
    AppModule.forRoot(auth, refusals),
    adapter,
    { logger: false },
  );
  await app.init();
  const fetch = (url: string, init: RequestInit) => adapter.fetch(url, init);
  return { app, auth, fetch };
}

/* ------------------------------------------------------------------ */
step("the default: Nest's own body");
const nest = await appWith();
const nestAnswer = await answerOf(nest.fetch, "/me");
show("GET /me, signed out", nestAnswer);
checkEqual(
  "401, Nest's body, application/json",
  [nestAnswer.status, nestAnswer.type?.split(";")[0], nestAnswer.body],
  [
    401,
    "application/json",
    {
      message: "A session is required.",
      error: "Unauthorized",
      statusCode: 401,
    },
  ],
);
await nest.app.close();

/* ------------------------------------------------------------------ */
step('refusals: "problem": requireSession()\'s answer');
const problem = await appWith("problem");
const problemAnswer = await answerOf(problem.fetch, "/me");
show("GET /me, signed out", problemAnswer);

// What requireSession() answers on a @bunnery/common router, for comparison.
const router = new BunRouter();
router.setLogger(noopLogger);
router.get("/me", requireSession(problem.auth), (_req, res) => {
  res.json({ ok: true });
});
const commonAnswer = await answerOf(
  (url, init) => router.fetch(url, init),
  "/me",
);
checkEqual(
  "the same status, type and body as requireSession()",
  problemAnswer,
  commonAnswer,
);
checkEqual(
  "a Problem Details body a client acts on by its code",
  [
    problemAnswer.type?.split(";")[0],
    (problemAnswer.body as { code: string }).code,
  ],
  ["application/problem+json", "UNAUTHORIZED"],
);

/* ------------------------------------------------------------------ */
step("signed in without the role: 403, the same shape");
const signUp = await problem.fetch(`${ORIGIN}/api/auth/sign-up/email`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: ORIGIN },
  body: JSON.stringify({
    email: "ada@example.com",
    password: PASSWORD,
    name: "Ada",
  }),
});
const cookie = (signUp.headers.get("set-cookie") ?? "").split(";")[0];
const signedIn = await answerOf(problem.fetch, "/me", cookie);
const forbidden = await answerOf(problem.fetch, "/me/admin", cookie);
show("GET /me/admin, signed in", forbidden);
checkEqual(
  "signed in passes; the admin route is a 403 Problem",
  [
    signedIn.status,
    forbidden.status,
    (forbidden.body as { code: string }).code,
  ],
  [200, 403, "FORBIDDEN"],
);
await problem.app.close();

summary();
