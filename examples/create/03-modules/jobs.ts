/**
 * `--with jobs`: an app with background jobs, made and run as a user runs it.
 *
 * ```bash
 * bun 03-modules/jobs.ts
 * ```
 *
 * - **What it adds**: `src/jobs.ts` (a `BunJobs` context, the `sendWelcome`
 *   job, a worker running it, `POST /welcome` and `GET /welcome/:id`),
 *   `test/jobs.test.ts`, the @bunnery/jobs dependency and the `JOBS_URL`
 *   setting, in a section of its own in `.env.example`.
 * - **The app answers**: `POST /welcome` adds a job and answers `202` with
 *   its id; the worker runs it in the background, and `GET /welcome/:id`
 *   reads it until it is `completed`, with what it answered. A body the
 *   job's schema refuses is a `400`, and an unknown id a `404`.
 * - **`JOBS_URL`**: unset, the jobs are kept in the process's memory and are
 *   gone after a restart (the negative control). Set to a SQLite file's
 *   path, they are kept there: the restarted app still finds the job. A
 *   Redis or Postgres URL works the same way, for several processes. A URL
 *   nothing answers at stops the start, with the driver's error, before the
 *   app listens.
 * - The app is made in a temporary folder with this repository's packages
 *   linked in (nothing is installed), and removed at the end.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import { json, makeApp } from "../shared/app";

title("--with jobs: background jobs");

const app = await makeApp({ modules: ["jobs"] });
const plain = await makeApp();

try {
  step("what it adds to the app");
  const manifest = JSON.parse(
    readFileSync(join(app.dir, "package.json"), "utf8"),
  ) as { dependencies: Record<string, string> };
  check(
    "src/jobs.ts and its test",
    ["src/jobs.ts", "test/jobs.test.ts"].every((path) =>
      existsSync(join(app.dir, path)),
    ),
  );
  check(
    "the @bunnery/jobs dependency",
    "@bunnery/jobs" in manifest.dependencies,
  );
  const example = readFileSync(join(app.dir, ".env.example"), "utf8");
  check(
    "JOBS_URL, documented in a Jobs section",
    /# ── \d+\. Jobs [\s\S]*\nJOBS_URL=\n/.test(example),
  );
  check(
    "createApp() installs the jobs ahead of the routes",
    readFileSync(join(app.dir, "src/app.ts"), "utf8").includes(
      "await installJobs(app);",
    ),
  );
  check(
    "negative control: an app made without it has none of that",
    !existsSync(join(plain.dir, "src/jobs.ts")) &&
      !readFileSync(join(plain.dir, ".env.example"), "utf8").includes(
        "JOBS_URL",
      ),
  );

  step("a job added over HTTP, run by the app's worker");
  const running = await app.start();
  const added = await running.fetch(
    "/welcome",
    json("POST", { email: "ada@example.com" }),
  );
  checkEqual("POST /welcome answers 202", added.status, 202);
  const { id } = (await added.json()) as { id: string };
  show("the job's id", id);
  let status: { state: string; result: unknown } = { state: "", result: null };
  await waitFor("the job to complete", async () => {
    status = (await (
      await running.fetch(`/welcome/${id}`)
    ).json()) as typeof status;
    return status.state === "completed";
  });
  checkEqual("GET /welcome/:id: completed, with what it answered", status, {
    id,
    state: "completed",
    attemptsMade: 1,
    result: { sentTo: "ada@example.com" },
  } as typeof status);
  checkEqual(
    "data the job's schema refuses: 400",
    (await running.fetch("/welcome", json("POST", { email: "not an address" })))
      .status,
    400,
  );
  checkEqual(
    "an unknown job: 404",
    (await running.fetch("/welcome/nope")).status,
    404,
  );
  checkEqual("SIGTERM closes the workers and exits 0", await running.stop(), 0);

  step("negative control: with JOBS_URL unset, a restart forgets the job");
  const again = await app.start();
  checkEqual(
    "the restarted app has no such job",
    (await again.fetch(`/welcome/${id}`)).status,
    404,
  );
  await again.stop();

  step("JOBS_URL set to a SQLite file: the jobs outlive a restart");
  const settings = { JOBS_URL: join(app.dir, "data/jobs.sqlite") };
  const first = await app.start(settings);
  const kept = (await (
    await first.fetch("/welcome", json("POST", { email: "grace@example.com" }))
  ).json()) as { id: string };
  await waitFor("the job to complete", async () => {
    const one = (await (await first.fetch(`/welcome/${kept.id}`)).json()) as {
      state: string;
    };
    return one.state === "completed";
  });
  await first.stop();
  check("the file was made", existsSync(settings.JOBS_URL));
  const second = await app.start(settings);
  const found = await second.fetch(`/welcome/${kept.id}`);
  checkEqual(
    "the restarted app still finds it, completed",
    [found.status, ((await found.json()) as { state: string }).state],
    [200, "completed"],
  );
  await second.stop();

  step("a JOBS_URL nothing answers stops the start, naming the failure");
  let refusal = "";
  try {
    const never = await app.start({ JOBS_URL: "postgres://127.0.0.1:9/app" });
    await never.stop();
  } catch (error) {
    refusal = (error as Error).message;
  }
  show("what the app printed", refusal.split("\n").slice(1, 3).join(" | "));
  check(
    "it never listened, and said the jobs driver failed",
    refusal.includes("never said where it listens") &&
      refusal.includes("sql driver failed"),
    refusal,
  );
} finally {
  app.remove();
  plain.remove();
}

summary();
