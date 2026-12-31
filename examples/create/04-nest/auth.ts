/**
 * `--base nest --with auth`: sign-up, sign-in and sessions as Nest modules,
 * made and run as a user runs them, beside the common app with the same
 * packages.
 *
 * ```bash
 * bun 04-nest/auth.ts
 * ```
 *
 * - **What it adds**: `src/auth/` (`AppAuthModule`: better-auth on
 *   @bunnery/nest's `AuthModule` under `/api/auth`, its options in
 *   `createAuth()`, and `GET /me` behind `AuthGuard`), `src/passwords.ts`
 *   (the common app's, word for word), `src/db/` from the sql module it
 *   brings in, and `src/security/` limiting better-auth's sign-in in place
 *   of the `POST /login` stub. The settings are the common app's
 *   (`BETTER_AUTH_SECRET` required, `BETTER_AUTH_URL` with its default).
 * - **The settings**: without the secret the app refuses to start and says
 *   which key; with one made by `openssl rand -base64 48`, it starts.
 * - **The app answers as the common app does**: a sign-up and a sign-in set
 *   a session cookie, `GET /me` answers the user with it, and without one
 *   it is a `401` whose type and body are the common app's (`AuthModule`'s
 *   `refusals: "problem"`). The sixth sign-in within a minute from one
 *   address is a `429`, and the user outlives a restart, their password
 *   hashed at `Bun.password`'s costs (the tests' cheap hash stays in the
 *   tests). The negative control: `--without security` does not limit the
 *   sign-ins.
 * - The apps are made in temporary folders with this repository's packages
 *   linked in (nothing is installed), and removed at the end.
 */
import type { RunningApp } from "../shared/app";
import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { json, makeApp, readJson } from "../shared/app";

title("--base nest --with auth: better-auth as a Nest module");

const app = await makeApp({ base: "nest", modules: ["auth"] });
const open = await makeApp({
  base: "nest",
  modules: ["auth"],
  without: ["security"],
});
const twin = await makeApp({ modules: ["auth"] });

/** A secret as `openssl rand -base64 48` makes one. */
const secret = randomBytes(48).toString("base64");

/** The keys a `.env.example` sets, in order. */
function keys(dir: string): string[] {
  return [
    ...readFileSync(join(dir, ".env.example"), "utf8").matchAll(
      /^([A-Z][A-Z0-9_]*)=/gm,
    ),
  ].map((match) => match[1] ?? "");
}

/** The cookies a response set, as a `cookie` header sends them back. */
function cookieOf(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}

/** `GET /me` without a session: its status, type and body. */
async function anonymousMe(running: RunningApp) {
  const response = await running.fetch("/me");
  return {
    status: response.status,
    type: response.headers.get("content-type"),
    body: await response.json(),
  };
}

const ada = {
  email: "ada@example.com",
  password: "correct horse battery staple",
  name: "Ada",
};

try {
  step("what it adds to the app");
  const files = [
    "src/auth/auth.module.ts",
    "src/auth/auth.controller.ts",
    "src/auth/auth.service.ts",
    "src/auth/auth.dto.ts",
    "src/auth/auth.interface.ts",
    "src/passwords.ts",
    "src/db/db.module.ts",
    "src/security/security.module.ts",
    "src/security/security.service.ts",
    "test/auth.test.ts",
  ];
  const missing = files.filter((path) => !existsSync(join(app.dir, path)));
  check(
    "src/auth/, one role per file, src/passwords.ts and src/db/",
    missing.length === 0,
    missing.join(", "),
  );
  checkEqual("result.implied names the sql module", app.result.implied, [
    { module: "sql", by: "auth" },
  ]);
  checkEqual(
    "src/passwords.ts is the common app's, word for word",
    readFileSync(join(app.dir, "src/passwords.ts"), "utf8"),
    readFileSync(join(twin.dir, "src/passwords.ts"), "utf8"),
  );
  checkEqual(
    "the same settings as the common app, in the same order",
    keys(app.dir),
    keys(twin.dir),
  );
  check(
    "security limits better-auth's sign-in, with no POST /login stub",
    !existsSync(join(app.dir, "src/security/security.controller.ts")) &&
      readFileSync(
        join(app.dir, "src/security/security.module.ts"),
        "utf8",
      ).includes('profile: "login"'),
  );
  check(
    "negative control: the common app has src/auth.ts, not src/auth/",
    existsSync(join(twin.dir, "src/auth.ts")) &&
      !existsSync(join(twin.dir, "src/auth")),
  );

  step("the secret: refused unset");
  let unset: string | undefined;
  try {
    const started = await app.start({});
    await started.stop();
  } catch (error) {
    unset = String(error);
  }
  check(
    "unset: refused, naming the key and how to make one",
    unset?.includes(
      "BETTER_AUTH_SECRET: is not set; make one with `openssl rand -base64 48`",
    ) === true,
  );

  step("sign up, sign in, GET /me");
  const running = await app.start({ BETTER_AUTH_SECRET: secret });
  checkEqual(
    "POST /api/auth/sign-up/email: 200",
    (await running.fetch("/api/auth/sign-up/email", json("POST", ada))).status,
    200,
  );
  const signedIn = await running.fetch(
    "/api/auth/sign-in/email",
    json("POST", { email: ada.email, password: ada.password }),
  );
  checkEqual("POST /api/auth/sign-in/email: 200", signedIn.status, 200);
  const me = await running.fetch("/me", {
    headers: { cookie: cookieOf(signedIn) },
  });
  checkEqual("GET /me with the session: 200", me.status, 200);
  checkEqual(
    "who is signed in",
    (await readJson(me, z.object({ email: z.string() }))).email,
    ada.email,
  );

  step("GET /me without a session: the common app's refusal");
  const nestRefusal = await anonymousMe(running);
  const twinRunning = await twin.start({ BETTER_AUTH_SECRET: secret });
  const commonRefusal = await anonymousMe(twinRunning);
  await twinRunning.stop();
  show("the Nest app's", nestRefusal);
  checkEqual("401, as Problem Details", nestRefusal.status, 401);
  checkEqual(
    "the same status, type and body as the common app's",
    nestRefusal,
    commonRefusal,
  );

  step("the sign-in limit: the sixth attempt within a minute is refused");
  const attempts: number[] = [];
  for (let attempt = 0; attempt < 5; attempt++) {
    attempts.push(
      (
        await running.fetch(
          "/api/auth/sign-in/email",
          json("POST", { email: ada.email, password: "wrong" }),
        )
      ).status,
    );
  }
  // One sign-in succeeded above, so the fifth wrong one is the sixth attempt.
  checkEqual(
    "wrong passwords: 401 four times, then 429",
    attempts,
    [401, 401, 401, 401, 429],
  );
  checkEqual(
    "SIGTERM: Nest ends the process with the signal",
    await running.stop(),
    143,
  );

  step("the user outlives a restart (the default SQLite file)");
  const restarted = await app.start({ BETTER_AUTH_SECRET: secret });
  checkEqual(
    "signed in again after the restart",
    (
      await restarted.fetch(
        "/api/auth/sign-in/email",
        json("POST", { email: ada.email, password: ada.password }),
      )
    ).status,
    200,
  );
  await restarted.stop();
  const stored = new Database(join(app.dir, "data/app.sqlite"), {
    readonly: true,
  })
    .query<{ password: string }, []>(
      "SELECT password FROM account WHERE password IS NOT NULL",
    )
    .get();
  check(
    "the app hashes at Bun.password's costs (the tests' cheap hash is theirs alone)",
    stored?.password.startsWith("$argon2id$v=19$m=65536,t=2,") === true,
  );

  step("negative control: --without security does not limit the sign-ins");
  const unguarded = await open.start({ BETTER_AUTH_SECRET: secret });
  await unguarded.fetch("/api/auth/sign-up/email", json("POST", ada));
  const statuses: number[] = [];
  for (let attempt = 0; attempt < 6; attempt++) {
    statuses.push(
      (
        await unguarded.fetch(
          "/api/auth/sign-in/email",
          json("POST", { email: ada.email, password: "wrong" }),
        )
      ).status,
    );
  }
  checkEqual(
    "six wrong passwords: 401 each",
    statuses,
    [401, 401, 401, 401, 401, 401],
  );
  await unguarded.stop();
} finally {
  app.remove();
  open.remove();
  twin.remove();
}

summary();
