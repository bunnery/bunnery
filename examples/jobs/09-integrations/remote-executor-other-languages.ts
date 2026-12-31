/**
 * Running a queue's jobs in another language: the reference remote
 * executors in the repository's `executors/<lang>/`, each started as its
 * `executor.json` says, with a Bun `remoteWorker` sending them jobs.
 *
 * ```bash
 * bun 09-integrations/remote-executor-other-languages.ts
 * EXAMPLE_DRIVER=postgres EXAMPLE_POSTGRES_URL=postgres://… bun 09-integrations/remote-executor-other-languages.ts
 * ```
 *
 * It runs the Node.js and Python references, the two whose toolchains are
 * the likeliest to be installed, and skips one whose tool is not on `PATH`,
 * saying so. `bun scripts/executors.ts` at the repository's root holds every
 * language to the full conformance checks.
 *
 * The points that are easy to get wrong:
 *
 * - **The handlers are the reference's contract**, the same in every
 *   language: `echo` answers its data, `progress` reports 50 and logs
 *   `half way`, `fail` fails with its data's `message` (and is retried until it is
 *   `dead`),
 *   `fatal` fails as `UnrecoverableJobError` (and is not), and `slow` waits
 *   its data's `ms`. Put your own beside them.
 * - **`binding` picks the wire**: `"http"` is one request per attempt,
 *   `"http-stream"` holds a stream that carries progress and logs as they
 *   happen.
 * - **`EXECUTOR_SECRET` is at least 32 bytes**, each key of a comma list
 *   too, or the executor does not start. A list is a rotation: the first key
 *   signs, any key is accepted. So the worker accepts the executor's answers
 *   only while its own list holds the executor's first key.
 * - **`SIGTERM` drains**: `/readyz` answers `503` with `draining`, the
 *   running attempt finishes and is answered, and the process exits 0.
 */
import { join } from "node:path";
import process from "node:process";
import { BunJobs, createDriver } from "@bunnery/jobs";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("Running a queue's jobs in another language");

/** The repository's reference executors. */
const EXECUTORS = join(import.meta.dir, "../../../executors");

// Two keys, each at least 32 bytes: `openssl rand -base64 48` makes one.
const OLD_KEY = "example-old-key-not-a-real-one-0123456789";
const NEW_KEY = "example-new-key-not-a-real-one-0123456789";

/** What `executor.json` says, in the parts used here. */
interface Manifest {
  /** The tools it needs; the first is looked for on `PATH`. */
  tools: { name: string }[];
  /** The commands that build it, run in its folder. */
  build: string[][];
  /** The command that starts it. */
  run: string[];
}

/** A started executor: its url, what it printed, and its process. */
interface Started {
  /** The url it listens on, from its `listening` line. */
  url: string;
  /** Each JSON line it printed after that one. */
  lines: Record<string, unknown>[];
  /** Its process. */
  proc: Bun.Subprocess<"ignore", "pipe", "pipe">;
}

/** Every executor process started, stopped at the end if still running. */
const started: Started[] = [];

/** Starts `lang`'s executor with `env`; `undefined` with its exit when it never listened. */
async function startExecutor(
  lang: string,
  manifest: Manifest,
  env: Record<string, string>,
): Promise<Started | { exitCode: number; stderr: string }> {
  const proc = Bun.spawn({
    cmd: manifest.run,
    cwd: join(EXECUTORS, lang),
    env: { ...process.env, EXECUTOR_PORT: "0", ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const lines: Record<string, unknown>[] = [];
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let url: string | undefined;
  /** Reads lines until one sets `url`, then keeps reading in the background. */
  const readLines = async (): Promise<void> => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      pending += decoder.decode(value, { stream: true });
      for (
        let end = pending.indexOf("\n");
        end !== -1;
        end = pending.indexOf("\n")
      ) {
        const line = pending.slice(0, end).trim();
        pending = pending.slice(end + 1);
        if (line === "") continue;
        const parsed = JSON.parse(line) as Record<string, unknown>;
        if (typeof parsed.listening === "string") url = parsed.listening;
        else lines.push(parsed);
      }
    }
  };
  const reading = readLines();
  await Promise.race([
    waitFor(`${lang} to listen`, () => url !== undefined, { timeout: 15_000 }),
    proc.exited,
  ]);
  if (url === undefined) {
    await reading;
    return {
      exitCode: await proc.exited,
      stderr: await new Response(proc.stderr).text(),
    };
  }
  // Its standard error is drained so a chatty executor never blocks.
  void new Response(proc.stderr).text();
  const one = { url, lines, proc };
  started.push(one);
  return one;
}

/** Whether `started` is a running executor. */
const listening = (value: Started | { exitCode: number }): value is Started =>
  "url" in value;

const jobs = new BunJobs({
  namespace: exampleNamespace("remote-executor-other-languages"),
  driver: createDriver(exampleDriver()),
  logger: () => {},
});
const workers: { close: (options?: { force?: boolean }) => Promise<void> }[] =
  [];
let queues = 0;

/** A queue of its own with a remote worker sending its jobs to `url`. */
function workerFor(
  url: string,
  binding: "http" | "http-stream",
  secret: string | string[],
) {
  const name = `polyglot-${++queues}`;
  const worker = jobs.remoteWorker(
    name,
    {
      url,
      secret,
      binding,
      transportRetry: { attempts: 2, maxDelay: 50 },
    },
    { pollInterval: 10, maxBlock: 20 },
  );
  void worker.run();
  workers.push(worker);
  return jobs.queue(name);
}

/** A job's record once it reaches `state`, or the state it was left in. */
async function settle(
  queue: ReturnType<typeof jobs.queue>,
  id: string,
  states: readonly string[],
  ms = 15_000,
) {
  const deadline = Date.now() + ms;
  for (;;) {
    const job = await queue.getJob(id);
    if (job !== null && job !== undefined && states.includes(job.state)) {
      return job;
    }
    if (Date.now() > deadline) return job;
    await Bun.sleep(20);
  }
}

const LANGS = ["node", "python"] as const;

try {
  for (const lang of LANGS) {
    const manifest = (await Bun.file(
      join(EXECUTORS, lang, "executor.json"),
    ).json()) as Manifest;
    const tool = manifest.tools[0].name;
    if (Bun.which(tool) === null) {
      step(`${lang}: skipped`);
      show("skipped", `${tool} is not on PATH`);
      continue;
    }

    step(`${lang}: built as executor.json says, then started`);
    for (const command of manifest.build) {
      const built = Bun.spawnSync({ cmd: command, cwd: join(EXECUTORS, lang) });
      checkEqual(`${lang}: ${command.join(" ")}`, built.exitCode, 0);
    }
    const executor = await startExecutor(lang, manifest, {
      EXECUTOR_SECRET: OLD_KEY,
      EXECUTOR_NAME: `${lang}-example`,
    });
    if (!listening(executor)) {
      throw new Error(`${lang} did not start: ${executor.stderr}`);
    }
    show("listening", executor.url);

    for (const binding of ["http", "http-stream"] as const) {
      step(`${lang} over ${binding}: the reference handlers`);
      const queue = workerFor(executor.url, binding, OLD_KEY);
      const echo = await queue.add("echo", { month: "2026-12" });
      const progress = await queue.add("progress", {});
      const fail = await queue.add(
        "fail",
        { message: "the printer is out of paper" },
        { attempts: 2, backoff: 0 },
      );
      const fatal = await queue.add("fatal", {}, { attempts: 3, backoff: 0 });
      const echoed = await settle(queue, echo.id, ["completed"]);
      checkEqual("echo answers its data", echoed?.returnValue, {
        month: "2026-12",
      });
      const progressed = await settle(queue, progress.id, ["completed"]);
      const logs = await queue.getJobLogs(progress.id);
      checkEqual(
        "progress: 50, the line half way, and its answer",
        [
          progressed?.progress,
          logs.logs.some((line) => String(line).includes("half way")),
          progressed?.returnValue,
        ],
        [50, true, { done: true }],
      );
      // Out of attempts, a job is dead: failed for good, kept for inspection.
      const failed = await settle(queue, fail.id, ["dead"]);
      checkEqual(
        "fail: dead after its two attempts, with its message",
        [failed?.state, failed?.failedReason?.message, failed?.attemptsMade],
        ["dead", "the printer is out of paper", 2],
      );
      const fataled = await settle(queue, fatal.id, ["dead"]);
      checkEqual(
        "fatal: an UnrecoverableJobError, not retried, though it had three attempts",
        [
          fataled?.state,
          fataled?.failedReason?.name,
          fataled?.failedReason?.message,
          fataled?.attemptsMade,
        ],
        ["dead", "UnrecoverableJobError", "this job cannot succeed", 1],
      );
      check(
        "the executor printed a ran line for each attempt",
        executor.lines.filter(
          (line) => line.ran === "fail" && line.job === fail.id,
        ).length === 2,
        executor.lines,
      );
    }

    step(`${lang}: a secret shorter than 32 bytes does not start`);
    const short = await startExecutor(lang, manifest, {
      EXECUTOR_SECRET: "too-short",
    });
    check(
      "it exits without listening, saying why",
      !listening(short) &&
        short.exitCode !== 0 &&
        short.stderr.includes("at least 32 bytes"),
      listening(short) ? short.url : short,
    );

    step(
      `${lang}: a comma list rotates keys: the first signs, any is accepted`,
    );
    const rotating = await startExecutor(lang, manifest, {
      EXECUTOR_SECRET: `${OLD_KEY},${NEW_KEY}`,
    });
    if (!listening(rotating)) {
      throw new Error(`${lang} did not start: ${rotating.stderr}`);
    }
    const oldOnly = workerFor(rotating.url, "http", OLD_KEY);
    const both = workerFor(rotating.url, "http", [NEW_KEY, OLD_KEY]);
    const newOnly = workerFor(rotating.url, "http", NEW_KEY);
    const [a, b, c] = await Promise.all(
      [oldOnly, both, newOnly].map((queue) => queue.add("echo", 1)),
    );
    checkEqual(
      "a worker on the old key, and one signing with the new, both served",
      [
        (await settle(oldOnly, a.id, ["completed"]))?.state,
        (await settle(both, b.id, ["completed"]))?.state,
      ],
      ["completed", "completed"],
    );
    check(
      "one that holds only the new key cannot verify answers signed with the old: its job waits",
      (await settle(newOnly, c.id, ["completed"], 2_000))?.state !==
        "completed",
    );

    step(`${lang}: SIGTERM drains, then exits 0`);
    const draining = await startExecutor(lang, manifest, {
      EXECUTOR_SECRET: OLD_KEY,
      EXECUTOR_DRAIN_GRACE_MS: "10000",
    });
    if (!listening(draining)) {
      throw new Error(`${lang} did not start: ${draining.stderr}`);
    }
    const slowQueue = workerFor(draining.url, "http", OLD_KEY);
    const slow = await slowQueue.add("slow", { ms: 1_500 });
    await waitFor("the slow job to start", () =>
      draining.lines.some((line) => line.ran === "slow"),
    );
    draining.proc.kill("SIGTERM");
    await Bun.sleep(100);
    const ready = await fetch(new URL("/readyz", draining.url));
    checkEqual(
      "/readyz answers 503 draining",
      [ready.status, ((await ready.json()) as { reason?: string }).reason],
      [503, "draining"],
    );
    checkEqual(
      "the running job finishes, and is answered",
      (await settle(slowQueue, slow.id, ["completed"]))?.state,
      "completed",
    );
    checkEqual("then the process exits 0", await draining.proc.exited, 0);
  }
} finally {
  await Promise.all(workers.map((worker) => worker.close({ force: true })));
  for (const one of started) {
    if (one.proc.exitCode === null) one.proc.kill("SIGKILL");
  }
  await jobs.purge();
  await jobs.close();
}

summary();
process.exit(process.exitCode ?? 0);
