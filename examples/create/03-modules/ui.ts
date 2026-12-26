/**
 * `--with ui`: an app with the admin consoles, made and run as a user runs
 * it.
 *
 * ```bash
 * bun 03-modules/ui.ts
 * ```
 *
 * - **What it adds**: the sign-in pages at `/auth` (`src/admin.ts`), the
 *   security console at `/admin/security` over its control plane at
 *   `/admin/security-api` (`src/securityConsole.ts`), with jobs the jobs
 *   console at `/admin/jobs` over `/admin/jobs-api` (`src/jobsConsole.ts`),
 *   @bunnery/ui, and auth and sql, which it brings in (`result.implied`).
 *   One setting, `SECURITY_OWNERS` (optional, never given a value). The
 *   typed client is generated from `src/documents.ts`, which leaves the
 *   admin routes out.
 * - **Who may use the consoles**: a browser that is not signed in is sent
 *   to the sign-in page; a signed-in user is refused (`403`) until their id
 *   is in `SECURITY_OWNERS`, and then the consoles' APIs answer them.
 * - **The negative controls**: an app made `--with jobs,ui --without
 *   security` has the jobs console and no security console, and `--with ui
 *   --without security` alone is refused, since it would have nothing to
 *   show.
 * - The apps are made in temporary folders with this repository's packages
 *   linked in (nothing is installed), and removed at the end.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { scaffold, ScaffoldError } from "@bunnery/create";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";
import { json, makeApp } from "../shared/app";

title("--with ui: the admin consoles, opened by the SECURITY_OWNERS users");

const app = await makeApp({ modules: ["jobs", "ui"] });
const jobsOnly = await makeApp({
  modules: ["jobs", "ui"],
  without: ["security"],
});

/** A secret as `openssl rand -base64 48` makes one. */
const secret = randomBytes(48).toString("base64");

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

/** The two consoles' APIs, each on a route that needs a permission. */
const SERVICES = "/admin/security-api/services";
const QUEUES = "/admin/jobs-api/queues";

try {
  step("what it adds to the app");
  const manifest = JSON.parse(
    readFileSync(join(app.dir, "package.json"), "utf8"),
  ) as {
    dependencies: Record<string, string>;
    scripts: Record<string, string>;
  };
  const example = readFileSync(join(app.dir, ".env.example"), "utf8");
  check(
    "src/admin.ts, both consoles, src/documents.ts and their tests",
    [
      "src/admin.ts",
      "src/securityConsole.ts",
      "src/jobsConsole.ts",
      "src/documents.ts",
      "test/securityConsole.test.ts",
      "test/jobsConsole.test.ts",
    ].every((path) => existsSync(join(app.dir, path))),
  );
  checkEqual(
    "result.implied: auth, then the sql auth needs",
    app.result.implied,
    [
      { module: "auth", by: "ui" },
      { module: "sql", by: "auth" },
    ],
  );
  check("the @bunnery/ui dependency", "@bunnery/ui" in manifest.dependencies);
  check(
    "SECURITY_OWNERS is optional and has no value",
    /# Optional \(default: none; nobody may use the consoles\)\n# Values: better-auth user ids, comma-separated\n# Example: \S+\nSECURITY_OWNERS=\n/.test(
      example,
    ),
  );
  check(
    "gen:client reads src/documents.ts",
    manifest.scripts["gen:client"]?.includes(
      "--module src/documents.ts --export documents",
    ) === true,
  );
  const map = readFileSync(join(app.dir, "src/client/api.gen.ts"), "utf8");
  check(
    "the typed client has the app's routes and none of the admin ones",
    map.includes('"POST /welcome"') && !map.includes("/admin/"),
  );
  check(
    "the last next step says how to open the consoles",
    app.result.nextSteps.at(-1)?.includes("SECURITY_OWNERS") === true,
  );

  step("signed out, then signed in but not an owner");
  const running = await app.start({ BETTER_AUTH_SECRET: secret });
  const page = await running.fetch("/admin/security", {
    headers: { accept: "text/html" },
    redirect: "manual",
  });
  checkEqual("the console page, signed out: 303", page.status, 303);
  check(
    "to the sign-in page, coming back after",
    page.headers
      .get("location")
      ?.includes("/auth/sign-in?returnTo=%2Fadmin%2Fsecurity") === true,
  );
  checkEqual(
    "the sign-up page: 200",
    (await running.fetch("/auth/sign-up")).status,
    200,
  );
  checkEqual(
    "the security API, signed out: 401",
    (await running.fetch(SERVICES)).status,
    401,
  );
  const signedUp = await running.fetch(
    "/api/auth/sign-up/email",
    json("POST", ada),
  );
  const cookie = cookieOf(signedUp);
  const { id } = (await (
    await running.fetch("/me", { headers: { cookie } })
  ).json()) as { id: string };
  check("GET /me answers the new user's id", id.length > 0);
  checkEqual(
    "the security API, not an owner: 403",
    (await running.fetch(SERVICES, { headers: { cookie } })).status,
    403,
  );
  checkEqual(
    "the jobs API, not an owner: 403",
    (await running.fetch(QUEUES, { headers: { cookie } })).status,
    403,
  );
  await running.stop();

  step("their id in SECURITY_OWNERS, and a restart");
  const owned = await app.start({
    BETTER_AUTH_SECRET: secret,
    SECURITY_OWNERS: id,
  });
  const signedIn = await owned.fetch(
    "/api/auth/sign-in/email",
    json("POST", { email: ada.email, password: ada.password }),
  );
  const session = { headers: { cookie: cookieOf(signedIn) } };
  checkEqual(
    "the security API: 200",
    (await owned.fetch(SERVICES, session)).status,
    200,
  );
  checkEqual(
    "the jobs API: 200",
    (await owned.fetch(QUEUES, session)).status,
    200,
  );
  checkEqual(
    "the security console's page: 200",
    (await owned.fetch("/admin/security", session)).status,
    200,
  );
  checkEqual(
    "the jobs console's page: 200",
    (await owned.fetch("/admin/jobs", session)).status,
    200,
  );
  await owned.stop();

  step("negative controls: without security");
  check(
    "--with jobs,ui --without security: the jobs console, no security console",
    existsSync(join(jobsOnly.dir, "src/jobsConsole.ts")) &&
      !existsSync(join(jobsOnly.dir, "src/securityConsole.ts")),
  );
  let refusal: unknown;
  try {
    await scaffold({
      directory: join(jobsOnly.dir, "..", "refused"),
      modules: ["ui"],
      without: ["security"],
      dryRun: true,
    });
  } catch (error) {
    refusal = error;
  }
  checkEqual(
    "--with ui --without security alone: refused",
    refusal instanceof ScaffoldError ? refusal.code : String(refusal),
    "refused-set",
  );
} finally {
  app.remove();
  jobsOnly.remove();
}

summary();
