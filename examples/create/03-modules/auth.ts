/**
 * `--with auth`: an app with sign-up, sign-in and sessions, made and run as a
 * user runs it.
 *
 * ```bash
 * bun 03-modules/auth.ts
 * ```
 *
 * - **What it adds**: `src/auth.ts` (better-auth with e-mail and password,
 *   its passwords hashed with `Bun.password`, its users kept in the app's
 *   database, mounted under `/api/auth`, and `GET /me`, which needs a
 *   session), `test/auth.test.ts`, @bunnery/auth and better-auth, the sql
 *   module it brings in (`result.implied`), and two settings:
 *   `BETTER_AUTH_SECRET` (required, never given a value) and
 *   `BETTER_AUTH_URL` (default `http://127.0.0.1:3000`). The security policy
 *   limits better-auth's sign-in in place of the `POST /login` stub.
 * - **The settings**: without the secret, or with the example's
 *   placeholder, the app refuses to start and says which; with one made by
 *   `openssl rand -base64 48`, it starts.
 * - **The app answers**: a sign-up and a sign-in set a session cookie,
 *   `GET /me` answers the user with it and `401` without; a wrong password
 *   is a `401`; the sixth sign-in within a minute from one address is a
 *   `429`, and the user outlives a restart, their password hashed at
 *   `Bun.password`'s costs (the tests' cheap hash stays in the tests). The negative controls: the app
 *   made without auth has the stub and no `/api/auth`, and the app made
 *   `--without security` does not limit the sign-ins.
 * - The apps are made in temporary folders with this repository's packages
 *   linked in (nothing is installed), and removed at the end.
 */
import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";
import { json, makeApp } from "../shared/app";

title("--with auth: sign-up, sign-in and sessions with better-auth");

const app = await makeApp({ modules: ["auth"] });
const open = await makeApp({ modules: ["auth"], without: ["security"] });
const plain = await makeApp();

/** A secret as `openssl rand -base64 48` makes one. */
const secret = randomBytes(48).toString("base64");

/** What a start that is refused printed, or `undefined` when it started. */
async function refused(
  made: typeof app,
  settings: Record<string, string>,
): Promise<string | undefined> {
  try {
    const running = await made.start(settings);
    await running.stop();
    return undefined;
  } catch (error) {
    return String(error);
  }
}

/** The cookies a response set, as a `cookie` header sends them back. */
function cookieOf(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}

const ada = {
  email: "ada@example.com",
  password: "correct horse battery staple",
  name: "Ada",
};

try {
  step("what it adds to the app");
  const manifest = JSON.parse(
    readFileSync(join(app.dir, "package.json"), "utf8"),
  ) as { dependencies: Record<string, string> };
  const example = readFileSync(join(app.dir, ".env.example"), "utf8");
  check(
    "src/auth.ts, its test, and src/db.ts from the sql module it brings in",
    ["src/auth.ts", "test/auth.test.ts", "src/db.ts"].every((path) =>
      existsSync(join(app.dir, path)),
    ),
  );
  checkEqual("result.implied names it", app.result.implied, [
    { module: "sql", by: "auth" },
  ]);
  check(
    "the @bunnery/auth and better-auth dependencies",
    "@bunnery/auth" in manifest.dependencies &&
      "better-auth" in manifest.dependencies,
  );
  check(
    "BETTER_AUTH_SECRET is required and has no value",
    /# Required\n# Values: a random string of 32 characters or more\n# Example: change-me-to-a-long-random-string\nBETTER_AUTH_SECRET=\n/.test(
      example,
    ),
  );
  check(
    "BETTER_AUTH_URL, with its default",
    example.includes(
      "# Optional (default: http://127.0.0.1:3000)\n# Values: a URL, without a path\n# Example: https://app.example.com\nBETTER_AUTH_URL=\n",
    ),
  );
  check(
    "the tests get a secret made for the run",
    readFileSync(join(app.dir, "test/setup.ts"), "utf8").includes(
      "Bun.env.BETTER_AUTH_SECRET = crypto.randomUUID() + crypto.randomUUID();",
    ),
  );
  check(
    "the first next step is the secret",
    app.result.nextSteps[0]?.startsWith(
      "Put a secret in .env as BETTER_AUTH_SECRET",
    ) === true,
  );
  check(
    "security limits better-auth's sign-in, with no POST /login stub",
    !readFileSync(join(app.dir, "src/security.ts"), "utf8").includes(
      '"/login"',
    ),
  );
  check(
    "negative control: an app made without it has the stub and no auth",
    readFileSync(join(plain.dir, "src/security.ts"), "utf8").includes(
      '"/login"',
    ) && !existsSync(join(plain.dir, "src/auth.ts")),
  );

  step("the secret: refused unset and as the placeholder, then started");
  const unset = await refused(app, {});
  check(
    "unset: refused, naming the key and how to make one",
    unset?.includes(
      "BETTER_AUTH_SECRET: is not set; make one with `openssl rand -base64 48`",
    ) === true,
  );
  const placeholder = await refused(app, {
    BETTER_AUTH_SECRET: "change-me-to-a-long-random-string",
  });
  check(
    "the example's placeholder: refused",
    placeholder?.includes(
      "BETTER_AUTH_SECRET: is still the example's placeholder",
    ) === true,
  );
  check(
    "a secret made with openssl: started",
    (await refused(app, { BETTER_AUTH_SECRET: secret })) === undefined,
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
    ((await me.json()) as { email: string }).email,
    ada.email,
  );
  const anonymous = await running.fetch("/me");
  checkEqual("GET /me without one: 401", anonymous.status, 401);
  checkEqual(
    "its code",
    ((await anonymous.json()) as { code: string }).code,
    "UNAUTHORIZED",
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
  await running.stop();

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
  plain.remove();
}

summary();
