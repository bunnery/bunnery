/**
 * `--base nest --with ui`: the admin consoles as Nest modules, made and run
 * as a user runs them, beside the common app with the same packages.
 *
 * ```bash
 * bun 04-nest/ui.ts
 * ```
 *
 * - **What it adds**: `src/admin/` (`AdminModule`: the sign-in pages at
 *   `/auth`, and who may use the consoles), `src/security-console/`
 *   (`SecurityConsoleModule`: the security console at `/admin/security`
 *   over its control plane at `/admin/security-api`), with jobs
 *   `src/jobs-console/` (`JobsConsoleModule`: @bunnery/nest's
 *   `BunJobsApiModule` at `/admin/jobs-api` and the jobs console at
 *   `/admin/jobs`), and `src/documents.ts`, which the typed client is
 *   generated from. The settings, the `gen:client` script and the typed
 *   client are the common app's, word for word.
 * - **Who may use the consoles, as on the common app**: a browser that is
 *   not signed in is sent to the sign-in page, and the consoles' APIs
 *   answer it `401`; a signed-in user is refused (`403`) until their id is
 *   in `SECURITY_OWNERS`, and after a restart the consoles and their APIs
 *   answer them. Each answer is compared with the common app's.
 * - **The negative controls**: an app made `--with jobs,ui --without
 *   security` has the jobs console and no security console, and `--with ui
 *   --without security` alone is refused with the common base's message.
 * - The apps are made in temporary folders with this repository's packages
 *   linked in (nothing is installed), and removed at the end.
 */
import type { MadeApp, RunningApp } from "../shared/app";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { scaffold } from "@bunnery/create";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";
import { json, makeApp } from "../shared/app";

title("--base nest --with ui: the admin consoles as Nest modules");

const app = await makeApp({ base: "nest", modules: ["jobs", "ui"] });
const twin = await makeApp({ modules: ["jobs", "ui"] });
const jobsOnly = await makeApp({
  base: "nest",
  modules: ["jobs", "ui"],
  without: ["security"],
});

/** A secret as `openssl rand -base64 48` makes one. */
const secret = randomBytes(48).toString("base64");

/** The two consoles' APIs, each on a route that needs a permission. */
const SERVICES = "/admin/security-api/services";
const QUEUES = "/admin/jobs-api/queues";

const ada = {
  email: "ada@example.com",
  password: "correct horse battery staple",
  name: "Ada",
};

/** The text of `path` in `made`'s folder. */
function read(made: MadeApp, path: string): string {
  return readFileSync(join(made.dir, path), "utf8");
}

/** The keys a `.env.example` sets, in order. */
function keys(made: MadeApp): string[] {
  return [...read(made, ".env.example").matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map(
    (match) => match[1] ?? "",
  );
}

/** The `gen:client` script of `made`'s `package.json`, as written there. */
function genClient(made: MadeApp): string {
  return (
    /"gen:client": "((?:[^"\\]|\\.)*)"/.exec(read(made, "package.json"))?.[1] ??
    ""
  );
}

/** The cookies a response set, as a `cookie` header sends them back. */
function cookieOf(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}

/** The id `GET /me` answers, or `""`. */
async function idOf(running: RunningApp, cookie: string): Promise<string> {
  const me = await (await running.fetch("/me", { headers: { cookie } })).text();
  return /"id":"([^"]+)"/.exec(me)?.[1] ?? "";
}

/** What one app answers on the way to opening its consoles, signed out, then signed in, then as an owner. */
interface Answers {
  /** The security console's page, signed out: its status. */
  readonly page: number;
  /** Where that answer sends the browser. */
  readonly location: string | null;
  /** The sign-up page's status. */
  readonly signUp: number;
  /** The two APIs, signed out. */
  readonly signedOut: readonly [number, number];
  /** The two APIs, signed in as somebody who is not an owner. */
  readonly notOwner: readonly [number, number];
  /** The two APIs and the two consoles' pages, as an owner, after a restart. */
  readonly owner: readonly [number, number, number, number];
  /** The exit codes of the two runs' SIGTERM. */
  readonly exits: readonly [number, number];
}

/** Opens `made`'s consoles as a person does: sign up, read the id, put it in SECURITY_OWNERS, restart. */
async function walk(made: MadeApp): Promise<Answers> {
  const running = await made.start({ BETTER_AUTH_SECRET: secret });
  const page = await running.fetch("/admin/security", {
    headers: { accept: "text/html" },
    redirect: "manual",
  });
  const signUp = (await running.fetch("/auth/sign-up")).status;
  const signedOut = [
    (await running.fetch(SERVICES)).status,
    (await running.fetch(QUEUES)).status,
  ] as const;
  const signedUp = await running.fetch(
    "/api/auth/sign-up/email",
    json("POST", ada),
  );
  const cookie = cookieOf(signedUp);
  const id = await idOf(running, cookie);
  const notOwner = [
    (await running.fetch(SERVICES, { headers: { cookie } })).status,
    (await running.fetch(QUEUES, { headers: { cookie } })).status,
  ] as const;
  const first = await running.stop();

  const owned = await made.start({
    BETTER_AUTH_SECRET: secret,
    SECURITY_OWNERS: id,
  });
  const signedIn = await owned.fetch(
    "/api/auth/sign-in/email",
    json("POST", { email: ada.email, password: ada.password }),
  );
  const session = { headers: { cookie: cookieOf(signedIn) } };
  const owner = [
    (await owned.fetch(SERVICES, session)).status,
    (await owned.fetch(QUEUES, session)).status,
    (await owned.fetch("/admin/security", session)).status,
    (await owned.fetch("/admin/jobs", session)).status,
  ] as const;
  const second = await owned.stop();
  return {
    page: page.status,
    location: page.headers.get("location"),
    signUp,
    signedOut,
    notOwner,
    owner,
    exits: [first, second],
  };
}

try {
  step("what it adds to the app");
  const files = [
    "src/admin/admin.module.ts",
    "src/admin/admin.service.ts",
    "src/admin/admin.interface.ts",
    "src/security-console/security-console.module.ts",
    "src/security-console/security-console.service.ts",
    "src/jobs-console/jobs-console.module.ts",
    "src/jobs-console/jobs-console.service.ts",
    "src/documents.ts",
    "test/signIn.test.ts",
    "test/securityConsole.test.ts",
    "test/jobsConsole.test.ts",
  ];
  const missing = files.filter((path) => !existsSync(join(app.dir, path)));
  check(
    "src/admin/, a folder per console and src/documents.ts",
    missing.length === 0,
    missing.join(", "),
  );
  check(
    "no file of the common app's (src/admin.ts, src/securityConsole.ts, src/jobsConsole.ts)",
    ["src/admin.ts", "src/securityConsole.ts", "src/jobsConsole.ts"].every(
      (path) => !existsSync(join(app.dir, path)),
    ),
  );
  checkEqual(
    "result.implied: auth, then the sql auth needs, as on the common app",
    app.result.implied,
    twin.result.implied,
  );
  checkEqual(
    "the same settings as the common app, in the same order",
    keys(app),
    keys(twin),
  );
  check(
    "gen:client reads src/documents.ts",
    genClient(app).includes("--module src/documents.ts --export documents"),
    genClient(app),
  );
  checkEqual(
    "the same gen:client script as the common app",
    genClient(app),
    genClient(twin),
  );
  checkEqual(
    "the same typed client, without the admin routes",
    read(app, "src/client/api.gen.ts"),
    read(twin, "src/client/api.gen.ts"),
  );
  check(
    "the jobs API is @bunnery/nest's BunJobsApiModule",
    read(app, "src/jobs-console/jobs-console.module.ts").includes(
      "BunJobsApiModule.forRootAsync(",
    ),
  );

  step("signed out, signed in, then an owner: the nest app and the common app");
  const nest = await walk(app);
  const common = await walk(twin);
  checkEqual("the console page, signed out: 303", nest.page, 303);
  check(
    "to the sign-in page, coming back after",
    nest.location?.includes("/auth/sign-in?returnTo=%2Fadmin%2Fsecurity") ===
      true,
  );
  checkEqual("the sign-up page: 200", nest.signUp, 200);
  checkEqual("the two APIs, signed out: 401", nest.signedOut, [401, 401]);
  checkEqual("the two APIs, not an owner: 403", nest.notOwner, [403, 403]);
  checkEqual(
    "as an owner, the two APIs and the two consoles' pages: 200",
    nest.owner,
    [200, 200, 200, 200],
  );
  checkEqual("a SIGTERM ends each run with 143", nest.exits, [143, 143]);
  checkEqual(
    "each answer is the common app's (its exit codes aside)",
    { ...nest, exits: [] },
    { ...common, exits: [] },
  );

  step("negative controls: without security");
  check(
    "--with jobs,ui --without security: the jobs console, no security console",
    existsSync(join(jobsOnly.dir, "src/jobs-console/jobs-console.module.ts")) &&
      !existsSync(join(jobsOnly.dir, "src/security-console")),
  );
  /** The message `scaffold()` refuses `base`'s `--with ui --without security` with. */
  const refusal = async (base: "nest" | "common") => {
    try {
      await scaffold({
        directory: join(jobsOnly.dir, "..", `refused-${base}`),
        base,
        modules: ["ui"],
        without: ["security"],
        dryRun: true,
      });
      return "made";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  };
  const nestRefusal = await refusal("nest");
  check(
    "--with ui --without security alone: refused",
    nestRefusal.includes("nothing to show"),
    nestRefusal,
  );
  checkEqual(
    "with the common base's message",
    nestRefusal,
    await refusal("common"),
  );
} finally {
  app.remove();
  twin.remove();
  jobsOnly.remove();
}

summary();
