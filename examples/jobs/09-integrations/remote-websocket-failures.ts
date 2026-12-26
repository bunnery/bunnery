/**
 * What goes wrong over WebSockets, and what each failure looks like.
 *
 * ```bash
 * bun 09-integrations/remote-websocket-failures.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/remote-websocket-failures.ts
 * ```
 *
 * Each failure of the `ws` binding has one outcome on the worker: an
 * attempt that settles once, a job refused by name, or a breaker that opens
 * and says why. None of them leaves a job half done.
 *
 * It checks:
 *
 * - **a wrong key**: the upgrade is refused `401`, and the worker's breaker
 *   opens at the first refusal, naming `SIGNATURE_INVALID` and what it
 *   means, while the job waits in its claim, unfailed;
 * - **a job over the server's `maxMessageBytes`**: refused by the worker
 *   itself (`TOO_LARGE`, dead at once: no attempt could send it) before it
 *   is sent, so the socket stays open and
 *   the next job runs on the same session;
 * - **a resume that reaches another executor** (a restart, or a load
 *   balancer without a sticky route): the session cannot be resumed, its
 *   attempt is asked about with `status`, found unknown and run again
 *   there, and the worker's record counts the session lost;
 * - **`tls.serverName` on a `wss:` url below Bun 1.4.4**: refused when the
 *   worker is created (a `ConfigError` naming the Bun it needs), because
 *   that Bun's WebSocket client checks the URL's host instead; accepted on
 *   a later Bun.
 */
import type { RemoteWebSocketServer } from "@bunnery/jobs/remote/serve";
import process from "node:process";
import { BunJobs, createDriver } from "@bunnery/jobs";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveWebSocket } from "@bunnery/jobs/remote/serve";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("What goes wrong over WebSockets");

// Both ends hold the same key, at least 32 bytes: `openssl rand -base64 48`.
const secret = "example-secret-not-a-real-one-0123456789";

/** How many times each executor's handler started, and a gate it waits on. */
const runs = { count: 0, gate: Promise.resolve() };
/** An executor holding `key`, named `name`. */
function executorOf(name: string, key = secret) {
  return createRemoteExecutor({
    secret: key,
    name,
    handlers: {
      resize: async (job) => {
        runs.count += 1;
        await runs.gate;
        return { width: (job.data as { width?: number }).width ?? 0 };
      },
    },
  });
}

/** What the worker logged at `error`, newest last. */
const errors: string[] = [];
const jobs = new BunJobs({
  namespace: exampleNamespace("remote-websocket-failures"),
  driver: createDriver(exampleDriver()),
  logger: (event: { level: string; message: string }) => {
    if (event.level === "error") {
      errors.push(event.message);
    }
  },
});

const servers: RemoteWebSocketServer[] = [];
/** Serves `executor` on loopback. */
function serve(
  executor: ReturnType<typeof executorOf>,
  options: { port?: number; maxMessageBytes?: number } = {},
): RemoteWebSocketServer {
  const server = serveWebSocket(executor, {
    port: 0,
    hostname: "127.0.0.1",
    ...options,
  });
  servers.push(server);
  return server;
}

const workers: { close: (options?: { force?: boolean }) => Promise<void> }[] =
  [];
let queues = 0;
/** A fresh queue and its remote worker over `target`. */
function workerOf(target: Record<string, unknown>) {
  const name = `media-${++queues}`;
  const worker = jobs.remoteWorker(
    name,
    {
      secret,
      health: { canary: false, readinessIntervalMs: 0 },
      heartbeat: { keepaliveMs: 1_000, resumeWindowMs: 2_000 },
      ...target,
    } as never,
    { pollInterval: 10, maxBlock: 20 },
  );
  workers.push(worker);
  void worker.run();
  return { worker, queue: jobs.queue(name) };
}

/** The stored record of a job once it reaches `state`. */
async function reaches(
  queue: ReturnType<typeof jobs.queue>,
  id: string,
  state: string,
) {
  await waitFor(
    `job ${id} ${state}`,
    async () => (await queue.getJob(id))?.state === state,
    { timeout: 20_000 },
  );
  return (await queue.getJob(id))!;
}

try {
  step("1. A wrong key: the breaker opens at the first refused upgrade");
  {
    const server = serve(executorOf("media-executor", `${secret}-rotated`));
    const { worker, queue } = workerOf({ url: server.url.href });
    const job = await queue.add("resize", { width: 640 });
    await waitFor("the breaker to open", () => errors.length > 0, {
      timeout: 10_000,
    });
    show("the worker said", errors[0]);
    check(
      "it names the refusal and what it means",
      errors[0]!.includes(
        "refused the WebSocket upgrade (SIGNATURE_INVALID)",
      ) && errors[0]!.includes("the two sides do not share the key"),
      errors[0],
    );
    check(
      "one refusal opened it, not five failures to connect",
      !errors[0]!.includes("in a row"),
      errors[0],
    );
    checkEqual(
      "the job waits in its claim, unfailed",
      (await queue.getJob(job.id))?.state,
      "active",
    );
    await worker.close({ force: true });
  }

  step("2. A job over maxMessageBytes: refused before it is sent");
  {
    const server = serve(executorOf("media-executor"), {
      maxMessageBytes: 65_536,
    });
    const { worker, queue } = workerOf({ url: server.url.href });
    const big = await queue.add(
      "resize",
      { width: 1, pad: "x".repeat(100_000) },
      { attempts: 1 },
    );
    const small = await queue.add("resize", { width: 2 });
    const refused = await reaches(queue, big.id, "dead");
    show("the big job's error", refused.failedReason?.message);
    check(
      "the worker refused it itself, by name",
      JSON.stringify(refused.failedReason).includes("TOO_LARGE"),
      refused.failedReason,
    );
    checkEqual(
      "the next job ran on the same session",
      (await reaches(queue, small.id, "completed")).returnValue,
      { width: 2 },
    );
    checkEqual("no socket was cut for it", worker.target.remote?.sessions, {
      open: 1,
      resumed: 0,
      lost: 0,
    });
  }

  step("3. A resume that reaches another executor: asked about, run again");
  {
    const first = serve(executorOf("media-executor-a"));
    const port = first.port!;
    const { worker, queue } = workerOf({ url: first.url.href });
    const release = Promise.withResolvers<void>();
    runs.count = 0;
    runs.gate = release.promise;
    // A lost attempt counts as one, as on any worker: two let it run again.
    const job = await queue.add("resize", { width: 1024 }, { attempts: 2 });
    await waitFor("the handler to start", () => runs.count === 1);
    // The socket drops, and the redial lands on a fresh executor: a
    // restart, or another instance behind a load balancer.
    await first.stop(true);
    servers.splice(servers.indexOf(first), 1);
    serve(executorOf("media-executor-b"), { port });
    release.resolve();
    const done = await reaches(queue, job.id, "completed");
    checkEqual("it completed", done.returnValue, { width: 1024 });
    checkEqual("the handler started twice, once on each", runs.count, 2);
    show("sessions", worker.target.remote?.sessions);
    check(
      "the old session counts lost, not resumed",
      (worker.target.remote?.sessions?.lost ?? 0) >= 1 &&
        worker.target.remote?.sessions?.resumed === 0,
      worker.target.remote?.sessions,
    );
  }

  step(
    "4. tls.serverName on a wss: url: refused on a Bun that would not check it",
  );
  {
    const needs =
      Bun.semver.order(Bun.version.split(/[-+]/, 1)[0]!, "1.4.4") < 0;
    let outcome = "accepted";
    try {
      const pinned = jobs.remoteWorker("media-pinned", {
        // An address the certificate covers, and the name it must also carry.
        url: "wss://10.0.0.5/jobs",
        secret,
        tls: { serverName: "media.internal" },
      });
      workers.push(pinned);
    } catch (error) {
      outcome = (error as Error).message;
    }
    show(`on Bun ${Bun.version}`, outcome);
    checkEqual(
      needs ? "refused, naming the Bun it needs" : "accepted",
      needs
        ? outcome.includes("needs Bun 1.4.4 or later")
        : outcome === "accepted",
      true,
    );
  }
} finally {
  await Promise.all(workers.map((worker) => worker.close({ force: true })));
  await jobs.purge();
  await jobs.close();
  await Promise.all(servers.map((server) => server.stop(true)));
}

summary();
process.exit(process.exitCode ?? 0);
