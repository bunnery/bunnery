/**
 * `--base nest --with jobs,cache,sql`: the three packages as Nest modules,
 * made and run as a user runs them.
 *
 * ```bash
 * bun 04-nest/modules.ts
 * ```
 *
 * - **What it adds**: one module folder per package, each with one role per
 *   file: `src/jobs/` (`JobsModule` on @bunnery/nest's `BunJobsModule`, the
 *   `jobs` queue and its worker), `src/cache/` (`AppCacheModule` on
 *   `BunCacheModule`) and `src/db/` (`DatabaseModule`, the database opened
 *   while the app starts). `AppModule` imports the three; the settings are
 *   the common base's (`JOBS_URL`, `CACHE_URL`, `DATABASE_URL`).
 * - **The app answers as the common app does**: `POST /welcome` adds a job
 *   (`202`) that the worker runs, read with `GET /welcome/:id`; `GET
 *   /squares/:n` is worked out once and then answered from the cache; `GET`
 *   and `POST /notes` read and write the database.
 * - **Shutdown**: SIGTERM stops the server, then each module's
 *   `onApplicationShutdown` closes the queue's worker, the cache and the
 *   database. With `JOBS_URL` on a SQLite file, a clean stop leaves no
 *   write-ahead log beside it; the negative control, a SIGKILL, leaves one.
 * - The apps are made in temporary folders with this repository's packages
 *   linked in (nothing is installed), and removed at the end.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import { json, makeApp, readJson } from "../shared/app";

title("--base nest --with jobs,cache,sql: the packages as Nest modules");

const app = await makeApp({
  base: "nest",
  modules: ["jobs", "cache", "sql"],
});
const twin = await makeApp({ modules: ["jobs", "cache", "sql"] });

/** The keys a `.env.example` sets, in order. */
function keys(dir: string): string[] {
  return [
    ...readFileSync(join(dir, ".env.example"), "utf8").matchAll(
      /^([A-Z][A-Z0-9_]*)=/gm,
    ),
  ].map((match) => match[1] ?? "");
}

/** A job's id, as `POST /welcome` answers it. */
const Added = z.object({ id: z.string() });

/** What `GET /welcome/:id` answers, every field of it (`result` is `null` until the job completes). */
const JobStatus = z.strictObject({
  id: z.string(),
  state: z.string(),
  attemptsMade: z.number(),
  result: z.object({ sentTo: z.string() }).nullable(),
});

try {
  step("what it adds to the app");
  const files = [
    "src/jobs/jobs.module.ts",
    "src/jobs/jobs.controller.ts",
    "src/jobs/jobs.service.ts",
    "src/jobs/jobs.dto.ts",
    "src/jobs/jobs.interface.ts",
    "src/cache/cache.module.ts",
    "src/cache/cache.controller.ts",
    "src/cache/cache.service.ts",
    "src/cache/cache.dto.ts",
    "src/db/db.module.ts",
    "src/db/db.controller.ts",
    "src/db/db.service.ts",
    "src/db/db.dto.ts",
    "src/db/db.interface.ts",
    "test/jobs.test.ts",
    "test/cache.test.ts",
    "test/db.test.ts",
  ];
  const missing = files.filter((path) => !existsSync(join(app.dir, path)));
  check(
    "a module folder per package, one role per file",
    missing.length === 0,
    missing.join(", "),
  );
  const appModule = readFileSync(join(app.dir, "src/app.module.ts"), "utf8");
  check(
    "AppModule imports JobsModule, AppCacheModule and DatabaseModule",
    ["JobsModule,", "AppCacheModule,", "DatabaseModule,"].every((line) =>
      appModule.includes(line),
    ),
  );
  check(
    "negative control: the common app has none of those folders",
    !existsSync(join(twin.dir, "src/jobs")) &&
      existsSync(join(twin.dir, "src/jobs.ts")),
  );
  checkEqual(
    "the same settings as the common app, in the same order",
    keys(app.dir),
    keys(twin.dir),
  );

  step("the routes answer as the common app's do");
  const settings = { JOBS_URL: join(app.dir, "data/jobs.sqlite") };
  const running = await app.start(settings);
  const added = await running.fetch(
    "/welcome",
    json("POST", { email: "ada@example.com" }),
  );
  checkEqual("POST /welcome answers 202", added.status, 202);
  const { id } = await readJson(added, Added);
  let status: z.infer<typeof JobStatus> | undefined;
  await waitFor("the job to complete", async () => {
    status = await readJson(await running.fetch(`/welcome/${id}`), JobStatus);
    return status.state === "completed";
  });
  checkEqual("GET /welcome/:id: completed, with what it answered", status, {
    id,
    state: "completed",
    attemptsMade: 1,
    result: { sentTo: "ada@example.com" },
  });
  checkEqual(
    "data the job's schema refuses: 400",
    (await running.fetch("/welcome", json("POST", { email: "not an address" })))
      .status,
    400,
  );
  const Square = z.object({ square: z.number(), computedAt: z.string() });
  const first = await readJson(await running.fetch("/squares/12"), Square);
  const second = await readJson(await running.fetch("/squares/12"), Square);
  check(
    "GET /squares/12: 144, then the same answer from the cache",
    first.square === 144 && second.computedAt === first.computedAt,
  );
  const note = await running.fetch(
    "/notes",
    json("POST", { text: "  milk  " }),
  );
  checkEqual("POST /notes answers 201", note.status, 201);
  const listed = await readJson(
    await running.fetch("/notes"),
    z.object({ notes: z.array(z.object({ text: z.string() })) }),
  );
  checkEqual(
    "GET /notes lists it, its text trimmed",
    listed.notes.map((one) => one.text),
    ["milk"],
  );
  checkEqual(
    "an empty note: 400",
    (await running.fetch("/notes", json("POST", { text: " " }))).status,
    400,
  );

  step("SIGTERM closes the worker, the cache and the database");
  const code = await running.stop();
  show("exit status", code);
  checkEqual("Nest ends the process with the signal: 143", code, 143);
  check(
    "the jobs file is closed: no write-ahead log left beside it",
    existsSync(settings.JOBS_URL) && !existsSync(`${settings.JOBS_URL}-wal`),
  );
  const again = await app.start(settings);
  const kept = await again.fetch(`/welcome/${id}`);
  checkEqual("the restarted app still finds the job", kept.status, 200);
  const killed = await again.kill();
  show("exit status after SIGKILL", killed);
  check(
    "negative control: a SIGKILL leaves the write-ahead log behind",
    existsSync(`${settings.JOBS_URL}-wal`),
  );
} finally {
  app.remove();
  twin.remove();
}

summary();
