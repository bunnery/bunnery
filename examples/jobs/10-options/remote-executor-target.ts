/**
 * Option tour: `remoteExecutorTarget()` without a container engine. A remote
 * executor whose jobs run off its own thread, in a `"child-process"` or a
 * `"worker-thread"`, driven by a real remote worker; the names it advertises;
 * and what it refuses.
 *
 * ```bash
 * bun 10-options/remote-executor-target.ts
 * EXAMPLE_DRIVER=sqlite bun 10-options/remote-executor-target.ts
 * ```
 *
 * - **`target`** takes the kinds a worker's `target` does that run off the
 *   thread: a container (`10-options/container-target.ts`), and here
 *   `"child-process"` and `"worker-thread"`. Each attempt is a fresh run of
 *   the **processor file**, a `defineProcessors([...])` default export.
 * - **What the processor writes comes back**: its `ctx.log()` lines in the
 *   job's log and its `job.updateProgress()` in the job's progress, written
 *   through the remote worker.
 * - **`names`** lists what the target runs, in the handshake; a name outside
 *   it is answered `handler-not-found`, and the job fails with
 *   `HandlerNotFoundError`, without starting a run.
 * - **Refused with a `ConfigError`**: `handlers` and `target` together (a
 *   name would have two places to run), `"in-process"` and a target factory
 *   (an executor's `handlers` already run in its process), and a function as
 *   the processor (it cannot be sent to another process).
 * - **`close()`** stops the runs still going; call it when the server stops.
 */
import process from "node:process";
import { BunJobs, createDriver, remoteExecutorTarget } from "@bunnery/jobs";
import type { WorkerTargetFactory } from "@bunnery/jobs";
import { createRemoteExecutor, REMOTE_CANARY_JOB } from "@bunnery/jobs/remote";
import type { RemoteExecutorTarget } from "@bunnery/jobs/remote";
import type { RanIn } from "../03-job-registry/processors/media-jobs";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("Option tour: remoteExecutorTarget() off the executor's thread");

// A placeholder, at least 32 bytes; a real one comes from the environment.
const SECRET = "example-remote-secret-not-a-real-one-0002";
const processor = new URL(
  "../03-job-registry/processors/media.ts",
  import.meta.url,
);

const namespace = exampleNamespace("remote-executor-target");
const jobs = new BunJobs({
  namespace,
  driver: createDriver(exampleDriver()),
  logger: () => {},
});
const fast = { pollInterval: 10, maxBlock: 20 } as const;

/** An executor on `target`, served on port 0, and a remote worker on `queue` calling it. */
function serve(queue: string, target: RemoteExecutorTarget) {
  const executor = createRemoteExecutor({
    secret: SECRET,
    name: `${queue}-executor`,
    target,
  });
  const sent = { invokes: 0 };
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      if (request.method === "POST") {
        const body = (await request
          .clone()
          .json()
          .catch(() => ({}))) as { op?: string; jobs?: { name?: string }[] };
        // A new worker's canary is an invoke of a test job of its own: not
        // counted, so the count is the queue's jobs.
        const canary = body.jobs?.some((job) => job.name === REMOTE_CANARY_JOB);
        if (body.op === "invoke" && canary !== true) sent.invokes += 1;
      }
      return await executor(request);
    },
  });
  const worker = jobs.remoteWorker(
    queue,
    { url: `http://127.0.0.1:${server.port}/jobs`, secret: SECRET },
    fast,
  );
  void worker.run();
  return {
    sent,
    close: async () => {
      await worker.close();
      await server.stop(true);
    },
  };
}

/** A job's stored record, once it reaches `state`. */
async function settled(queue: string, id: string, state: string) {
  const q = jobs.queue(queue);
  await waitFor(`job ${id} ${state}`, async () => {
    return (await q.getJob(id))?.state === state;
  });
  return (await q.getJob(id))!;
}

const targets: { close: () => Promise<void> }[] = [];
const served: { close: () => Promise<void> }[] = [];

try {
  /* ---------------------------------------------------------------- */
  step('1. target: "child-process" — each attempt in a fresh process');

  const child = remoteExecutorTarget({ target: "child-process", processor });
  targets.push(child);
  show("the target", { id: child.id, kind: child.kind, names: child.names });
  served.push(serve("media-child", child));
  const resize = await jobs
    .queue("media-child")
    .add("resize", { imageId: 7, width: 640 });
  const resized = await settled("media-child", resize.id, "completed");
  const where = resized.returnValue as RanIn & { file: string };
  show("where it ran", where);
  checkEqual(
    "run in another process, told it is a child process",
    [where.pid !== process.pid, where.mode, where.file],
    [true, "child-process", "images/7-640w.webp"],
  );
  checkEqual(
    "its updateProgress(50) came back as the job's progress",
    resized.progress,
    50,
  );

  /* ---------------------------------------------------------------- */
  step('2. target: "worker-thread" — in a Worker, and its log comes back');

  const thread = remoteExecutorTarget({ target: "worker-thread", processor });
  targets.push(thread);
  served.push(serve("media-thread", thread));
  const transcode = await jobs
    .queue("media-thread")
    .add("transcode", { videoId: 3, codec: "av1" });
  const transcoded = await settled("media-thread", transcode.id, "completed");
  const ran = transcoded.returnValue as RanIn & { passes: number };
  checkEqual(
    "in this process, off its main thread",
    [ran.pid === process.pid, ran.mainThread, ran.mode],
    [true, false, "worker-thread"],
  );
  const log = await jobs.queue("media-thread").getJobLogs(transcode.id);
  show("the job's log", log.logs);
  check(
    "the processor's ctx.log() lines are in the job's log",
    log.logs.includes("pass 1 of video 3") &&
      log.logs.includes("pass 2 of video 3"),
    log.logs,
  );

  /* ---------------------------------------------------------------- */
  step("3. names: a name outside the list never starts a run");

  const named = remoteExecutorTarget({
    target: "worker-thread",
    processor,
    names: ["resize", "notify"],
  });
  targets.push(named);
  const namedServer = serve("media-named", named);
  served.push(namedServer);
  const archive = await jobs.queue("media-named").add("archive", {});
  const missing = await settled("media-named", archive.id, "dead");
  checkEqual(
    "HandlerNotFoundError, not retried, and nothing sent to the executor",
    [
      missing.failedReason?.name,
      missing.attemptsMade,
      namedServer.sent.invokes,
    ],
    ["HandlerNotFoundError", 1, 0],
  );
  const notify = await jobs
    .queue("media-named")
    .add("notify", { to: "ada@example.com" });
  checkEqual(
    "a listed name runs",
    (
      (await settled("media-named", notify.id, "completed")).returnValue as {
        sent: string;
      }
    ).sent,
    "ready: ada@example.com",
  );

  /* ---------------------------------------------------------------- */
  step("4. what it refuses, before anything starts");

  const CONFIG = { name: "ConfigError" };
  await checkRejects(
    "handlers and target together",
    () =>
      // The types refuse the pair too; the cast shows the run-time check.
      createRemoteExecutor({
        secret: SECRET,
        handlers: { resize: () => "here" },
        target: child,
      } as unknown as Parameters<typeof createRemoteExecutor>[0]),
    CONFIG,
  );
  await checkRejects(
    '"in-process"',
    () =>
      remoteExecutorTarget({
        target: "in-process" as "worker-thread",
        processor,
      }),
    CONFIG,
  );
  const factory: WorkerTargetFactory = () => {
    throw new Error("never called");
  };
  await checkRejects(
    "a target factory",
    () =>
      remoteExecutorTarget({
        target: factory as unknown as "worker-thread",
        processor,
      }),
    CONFIG,
  );
  await checkRejects(
    "a function as the processor",
    () =>
      remoteExecutorTarget({
        target: "child-process",
        processor: (() => "done") as unknown as string,
      }),
    CONFIG,
  );
} finally {
  for (const server of served) await server.close();
  for (const target of targets) await target.close();
  await jobs.purge();
  await jobs.close();
}

summary();
process.exit(process.exitCode ?? 0);
