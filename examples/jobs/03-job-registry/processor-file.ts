/**
 * One processor file, many job names: `defineProcessors`, run off the
 * worker's thread.
 *
 * ```bash
 * bun 03-job-registry/processor-file.ts
 * EXAMPLE_DRIVER=sqlite bun 03-job-registry/processor-file.ts
 * ```
 *
 * `jobs.start()` takes the registry's handlers as functions, so it runs them
 * in the worker's own thread. To run a registry somewhere else — a `Worker`,
 * a child process — the worker needs a **file**, and a file default-exports
 * one processor. `defineProcessors([resize, transcode, notify])` is that one
 * processor: it looks each job's name up and calls its handler.
 *
 * Worth knowing:
 *
 * - The definitions are plain `{ name, handler }` objects in a module of
 *   their own ([`processors/media-jobs.ts`](./processors/media-jobs.ts)).
 *   The producer imports it for the names and defines them with their
 *   options; the processor file ([`processors/media.ts`](./processors/media.ts))
 *   imports it for the handlers. `defineProcessors` also takes
 *   `jobs.definitions()` or a `JobDefinitions`.
 * - The worker is `jobs.worker(<the registry queue>, file, { target })`: the
 *   queue `define`/`now` add to, `"jobs"` unless `registryQueue` names
 *   another.
 * - A name the producer defines but the deployed file does not is a job no
 *   retry can save: it fails with `HandlerNotFoundError` (an
 *   `UnrecoverableJobError`), at its first attempt, however many it was
 *   given (step 2).
 */
import type { Notify, RanIn, Resize, Transcode } from "./processors/media-jobs";
import process from "node:process";
import { BunJobs } from "@bunnery/jobs";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import { notify, resize, transcode } from "./processors/media-jobs";

title("Job registry: one processor file for many names");

const processorFile = new URL("./processors/media.ts", import.meta.url);
/** How long to wait for anything that starts a thread or a process. */
const LONG = { timeout: 30_000 };

/** The targets that need a file: each attempt runs away from this thread. */
const targets = ["worker-thread", "child-process"] as const;

for (const target of targets) {
  /* ---------------------------------------------------------------- */
  step(`1. ${target}: one worker, one file, three job names`);

  const jobs = new BunJobs({
    namespace: exampleNamespace(`media-${target}`),
    driver: exampleDriver(),
    defaultJobOptions: { removeOnComplete: false },
  });

  // The producer's side: names and their options. The handlers come along
  // with the definitions, but they run only where the processor file runs.
  jobs.define(resize.name, resize.handler, { attempts: 2 });
  jobs.define(transcode.name, transcode.handler, { timeout: 10_000 });
  jobs.define(notify.name, notify.handler);
  // Defined here, absent from the deployed file: a newer producer, say.
  jobs.define("archive", () => ({ archived: true }), { attempts: 3 });

  const worker = jobs.worker("jobs", processorFile, {
    target,
    pollInterval: 20,
  });
  void worker.run();

  const queue = jobs.queue("jobs");
  const added = [
    await jobs.now<Resize>("resize", { imageId: 7, width: 640 }),
    await jobs.now<Transcode>("transcode", { videoId: 3, codec: "av1" }),
    await jobs.now<Notify>("notify", { to: "ada@example.com" }),
  ];

  /** A job as stored now, once it has settled; `null` until then. */
  const settledJob = async (id: string) => {
    const job = await queue.getJob(id);
    return job?.state === "completed" || job?.state === "dead" ? job : null;
  };
  await waitFor(
    "the three jobs to settle",
    async () =>
      (await Promise.all(added.map(async (job) => settledJob(job.id)))).every(
        (job) => job !== null,
      ),
    LONG,
  );
  const finished = await Promise.all(
    added.map(async (job) => settledJob(job.id)),
  );
  const results = finished.map((job) => ({
    name: job?.name,
    state: job?.state,
    result: job?.returnValue as (RanIn & Record<string, unknown>) | null,
  }));
  show(
    "results",
    results.map(({ name, state, result }) => ({ name, state, ...result })),
  );

  checkEqual(
    "each name completed with its own handler's result",
    results.map(({ name, state, result }) => [
      name,
      state,
      result?.file ?? result?.passes ?? result?.sent,
    ]),
    [
      ["resize", "completed", "images/7-640w.webp"],
      ["transcode", "completed", 2],
      ["notify", "completed", "ready: ada@example.com"],
    ],
  );
  checkEqual(
    `every attempt ran on the ${target} target (BUN_JOBS_MODE)`,
    results.map(({ result }) => result?.mode),
    [target, target, target],
  );
  if (target === "worker-thread") {
    check(
      "in a Worker of this process: same pid, not the main thread",
      results.every(
        ({ result }) =>
          result?.pid === process.pid && result.mainThread === false,
      ),
      results,
    );
  } else {
    check(
      "in a child process: another pid",
      results.every(({ result }) => result && result.pid !== process.pid),
      results,
    );
  }
  const transcodeLogs = await queue.getJob(added[1].id);
  checkEqual(
    "the transcode handler's ctx.log lines reached the job's log",
    (await transcodeLogs?.getLogs())?.logs,
    ["pass 1 of video 3", "pass 2 of video 3"],
  );

  /* ---------------------------------------------------------------- */
  step(`2. ${target}: a name the file does not define`);

  const archive = await jobs.now("archive", { videoId: 3 });
  await waitFor(
    "the archive job to settle",
    async () => (await settledJob(archive.id)) !== null,
    LONG,
  );
  const deadJob = await settledJob(archive.id);
  show("archive", {
    state: deadJob?.state,
    attemptsMade: deadJob?.attemptsMade,
    maxAttempts: deadJob?.maxAttempts,
    failedReason: deadJob?.failedReason?.message,
  });
  checkEqual(
    "dead at its first of 3 attempts, a HandlerNotFoundError",
    [
      deadJob?.state,
      deadJob?.attemptsMade,
      deadJob?.maxAttempts,
      deadJob?.failedReason?.name,
    ],
    ["dead", 1, 3, "HandlerNotFoundError"],
  );
  checkEqual(
    "its message names the job",
    deadJob?.failedReason?.message,
    'No processor is defined for "archive" in this processor file',
  );

  await worker.close();
  await jobs.purge();
  await jobs.close();
}

summary();
