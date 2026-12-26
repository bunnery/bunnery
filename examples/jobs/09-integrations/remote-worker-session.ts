/**
 * A remote worker over the session binding: one long-lived WebSocket to the
 * executor, instead of one HTTP request per attempt.
 *
 * ```bash
 * bun 09-integrations/remote-worker-session.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/remote-worker-session.ts
 * ```
 *
 * A compute provider's execute facet declares `shape: "session"` and opens
 * channels with `open()`; the worker holds `sessions` of them (1 by default,
 * at most 64). Each begins with a signed `hello` and the executor's signed
 * `welcome`, and every frame after is signed and sequenced, so the channel
 * itself needs no trust. On the executor's side, `executor.acceptSession(io)`
 * serves one channel: here a `Bun.serve` WebSocket. Both sides are written
 * in this file, about forty lines each, which is all a provider for a
 * WebSocket platform needs.
 *
 * It checks:
 *
 * - a job runs over the session, its progress arriving as it runs, and the
 *   record shows the binding and `remote.sessions` (open, resumed, lost);
 * - `sessions: 2` holds two channels and spreads the jobs over them;
 * - the canary runs over the session too, before the first job;
 * - the executor's heartbeat comes every `heartbeatMs` (here 1 s) or every
 *   `heartbeat.keepaliveMs` the worker asks for, whichever is longer;
 * - a channel that goes silent is dropped after `heartbeat.livenessTimeoutMs`,
 *   counted lost, and the job is asked about and run again on a new one;
 * - an executor that drains closes its sessions once the running job is done
 *   and takes no new invoke on them; the next job goes to a fresh session;
 * - a worker with the wrong key: the executor refuses its hello, and the
 *   breaker opens at once, naming the key;
 * - both conformance kits: `runExecuteConformance` on the provider (a session
 *   facet: its shape and its limits against the platform's) and
 *   `conformRemoteExecutor` on the executor; each fails a planted fault (a
 *   facet that claims more time than the platform gives, an answer
 *   re-encoded on its way back).
 */
import type { DuplexSession, TransportClose } from "@bunnery/jobs/provider";
import type { ExecutorSessionIO, RemoteExecutor } from "@bunnery/jobs/remote";
import type { ServerWebSocket } from "bun";
import process from "node:process";
import { BunJobs, createDriver } from "@bunnery/jobs";
import { defineComputeProvider } from "@bunnery/jobs/provider";
import {
  fakeExecutePlatform,
  runExecuteConformance,
} from "@bunnery/jobs/provider/testing";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { conformRemoteExecutor } from "@bunnery/jobs/remote/testing";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("A remote worker over a WebSocket session");

// Both ends hold the same key, at least 32 bytes: `openssl rand -base64 48`.
const secret = "example-secret-not-a-real-one-0123456789";

/** An async queue of frames, read once in order: a channel's inbound side. */
function inbox() {
  const items: Uint8Array[] = [];
  let wake: (() => void) | undefined;
  let ended = false;
  return {
    push(frame: Uint8Array) {
      items.push(frame);
      wake?.();
    },
    end() {
      ended = true;
      wake?.();
    },
    async *frames(): AsyncGenerator<Uint8Array> {
      for (;;) {
        if (items.length > 0) {
          yield items.shift()!;
        } else if (ended) {
          return;
        } else {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          wake = undefined;
        }
      }
    },
  };
}

// --- the executor's side: each WebSocket is one session ---------------------

/** What each socket holds. */
interface SocketData {
  /** Its inbound frames. */
  inbound: ReturnType<typeof inbox>;
}

/** The executor this server serves; step 5 swaps in a second one. */
let current: RemoteExecutor = createRemoteExecutor({
  secret,
  name: "media-executor",
  heartbeatMs: 1_000,
  handlers: {
    resize: async (job) => {
      const { width, slowMs } = job.data as { width: number; slowMs?: number };
      await job.updateProgress(50);
      if (slowMs !== undefined) {
        await Bun.sleep(slowMs);
      }
      return { width };
    },
  },
});
const first = current;
/** Each session the server accepted, and which executor took it. */
const accepted: { executor: RemoteExecutor; label: string }[] = [];
/** Each frame the executor sent, by session (step 4). */
const sentOps: { label: string; op: string }[] = [];
/** While true, nothing the executor sends reaches the worker (step 5). */
let silent = false;

const server = Bun.serve<SocketData>({
  port: 0,
  hostname: "127.0.0.1",
  fetch(request, srv) {
    return srv.upgrade(request, { data: { inbound: inbox() } })
      ? undefined
      : new Response("WebSocket only", { status: 426 });
  },
  websocket: {
    open(ws: ServerWebSocket<SocketData>) {
      const label = `ws ${ws.remoteAddress}#${accepted.length + 1}`;
      const io: ExecutorSessionIO = {
        capabilities: { encoding: "text" },
        label,
        send: async (frame) => {
          const text = new TextDecoder().decode(frame);
          // "BJ1 <seq> <ack> <mac> <json>": the op, for step 4's count.
          const json = text.split(" ").slice(4).join(" ");
          sentOps.push({
            label,
            op: (JSON.parse(json) as { op: string }).op,
          });
          if (!silent) {
            ws.send(text);
          }
        },
        frames: ws.data.inbound.frames(),
        close: async (options) => {
          // The refusal's code goes out as the close's reason.
          ws.close(4000, options?.reason ?? "");
        },
      };
      accepted.push({ executor: current, label });
      current.acceptSession(io);
    },
    message(ws, message) {
      ws.data.inbound.push(
        typeof message === "string"
          ? new TextEncoder().encode(message)
          : new Uint8Array(message),
      );
    },
    close(ws) {
      ws.data.inbound.end();
    },
  },
});
// The target's url is the executor's https: address (http: on loopback);
// a WebSocket takes it as it is, and upgrades.
const url = `http://127.0.0.1:${server.port}/jobs`;

// --- the worker's side: a provider whose facet opens WebSockets -------------

/** Opens one WebSocket session to `endpoint`. */
async function openWebSocket(endpoint: string): Promise<DuplexSession> {
  const ws = new WebSocket(endpoint);
  const inbound = inbox();
  let settle!: (close: TransportClose) => void;
  const closed = new Promise<TransportClose>((resolve) => {
    settle = resolve;
  });
  ws.addEventListener("message", (event) => {
    inbound.push(new TextEncoder().encode(String(event.data)));
  });
  ws.addEventListener("close", (event) => {
    inbound.end();
    settle({
      clean: event.wasClean,
      code: event.code,
      ...(event.reason === "" ? {} : { reason: event.reason }),
    });
  });
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve(), { once: true });
    ws.addEventListener("error", () => reject(new Error("could not connect")), {
      once: true,
    });
  });
  return {
    label: endpoint,
    send: async (frame) => ws.send(new TextDecoder().decode(frame)),
    frames: inbound.frames(),
    closed,
    close: async (options) => {
      ws.close(1000, options?.reason ?? "");
    },
    bufferedBytes: () => ws.bufferedAmount,
  };
}

const webSocketExecute = defineComputeProvider<{ region: string }>({
  name: "@acme/bun-jobs-provider-websocket",
  version: "1.0.0",
  kind: "websocket",
  apiVersion: { core: "0.1", execute: "0.2" },
  execute: () => ({
    capabilities: {
      binding: "acme-ws",
      shape: "session",
      direction: "forward",
      streaming: true,
      duplex: true,
      ordered: true,
      reliable: true,
      flowControl: true,
      maxFrameBytes: 1_000_000,
      maxMessageBytes: 1_000_000,
      encoding: "text",
      confidential: true, // loopback here; TLS (wss:) on a real platform
      resumable: false,
      maxDurationMs: 60_000,
    },
    open: async (ctx) => await openWebSocket(ctx.endpoint.url),
  }),
});

/** The warnings and errors the workers logged. */
const logs: string[] = [];
const jobs = new BunJobs({
  namespace: exampleNamespace("remote-worker-session"),
  driver: createDriver(exampleDriver()),
  logger: (event) => {
    if (event.level === "warn" || event.level === "error") {
      logs.push(event.message);
    }
  },
});

let queues = 0;
/** A fresh queue and its remote worker over the WebSocket provider. */
function workerOf(extra: Record<string, unknown> = {}) {
  const name = `media-${++queues}`;
  const worker = jobs.remoteWorker(
    name,
    {
      provider: webSocketExecute({ region: "local" }),
      url,
      secret,
      health: { canary: false, readinessIntervalMs: 0 },
      ...extra,
    } as never,
    { pollInterval: 10, maxBlock: 20 },
  );
  void worker.run();
  return { worker, queue: jobs.queue(name) };
}

/** A job's stored record, once it reaches `state`. */
async function settled(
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

const workers: { close: (options?: { force?: boolean }) => Promise<void> }[] =
  [];

try {
  step("1. A job runs over one session, its progress arriving as it runs");
  {
    const { worker, queue } = workerOf();
    workers.push(worker);
    const progress: unknown[] = [];
    const job = await queue.add("resize", { width: 640 });
    const done = await settled(queue, job.id, "completed");
    progress.push(done.progress);
    checkEqual("the handler's result", done.returnValue, { width: 640 });
    checkEqual("its progress reached the job", done.progress, 50);
    show("remote", worker.target.remote);
    checkEqual(
      "the record: the binding and one open session",
      [worker.target.remote?.binding, worker.target.remote?.sessions],
      ["acme-ws", { open: 1, resumed: 0, lost: 0 }],
    );
  }

  step("2. sessions: 2 holds two channels, and spreads the jobs over them");
  {
    const before = accepted.length;
    const { worker, queue } = workerOf({ sessions: 2 });
    workers.push(worker);
    for (let index = 0; index < 4; index += 1) {
      const job = await queue.add("resize", { width: index });
      await settled(queue, job.id, "completed");
    }
    await waitFor(
      "two sessions",
      () => worker.target.remote?.sessions?.open === 2,
    );
    checkEqual("the server accepted two sessions", accepted.length - before, 2);
  }

  step("3. The canary runs over the session, before the first job");
  {
    const { worker, queue } = workerOf({ health: { canaryIntervalMs: 0 } });
    workers.push(worker);
    const job = await queue.add("resize", { width: 1 });
    await settled(queue, job.id, "completed");
    show("health", worker.target.remote?.health);
    checkEqual(
      "healthy, its canary passed over the WebSocket",
      [
        worker.target.remote?.health?.state,
        worker.target.remote?.health?.canary?.ok,
      ],
      ["healthy", true],
    );
  }

  step("4. Heartbeats: the executor's heartbeatMs or the worker's keepalive");
  {
    /** The heartbeats one session carried while a 2.5 s job ran. */
    async function heartbeatsWith(keepaliveMs?: number): Promise<number> {
      const { worker, queue } = workerOf(
        keepaliveMs === undefined ? {} : { heartbeat: { keepaliveMs } },
      );
      workers.push(worker);
      const before = accepted.length;
      const job = await queue.add("resize", { width: 1, slowMs: 2_500 });
      await settled(queue, job.id, "completed");
      const label = accepted[before]?.label;
      await worker.close();
      return sentOps.filter(
        (entry) => entry.label === label && entry.op === "heartbeat",
      ).length;
    }
    const fast = await heartbeatsWith(1_000);
    show("heartbeats with keepaliveMs 1000", fast);
    check(
      "with keepaliveMs 1000, one about every second (heartbeatMs is 1000)",
      fast >= 2,
      fast,
    );
    const slow = await heartbeatsWith();
    show("heartbeats with the default keepaliveMs", slow);
    checkEqual(
      "with the default 10 s keepalive, none in 2.5 s: the longer of the two wins",
      slow,
      0,
    );
  }

  step("5. A channel that goes silent is dropped after livenessTimeoutMs");
  {
    const from = logs.length;
    const { worker, queue } = workerOf({
      heartbeat: { keepaliveMs: 1_000, livenessTimeoutMs: 2_000 },
    });
    workers.push(worker);
    const warmup = await queue.add("resize", { width: 1 });
    await settled(queue, warmup.id, "completed");
    // From now on nothing the executor sends reaches the worker.
    silent = true;
    const job = await queue.add("resize", { width: 2, slowMs: 500 });
    await waitFor("the session to be dropped", () =>
      logs
        .slice(from)
        .some((line) =>
          line.includes("was lost: nothing arrived on it for 2000ms"),
        ),
    );
    silent = false;
    show(
      "warn",
      logs.slice(from).find((line) => line.includes("was lost")),
    );
    check(
      "the warning names the liveness timeout",
      logs
        .slice(from)
        .some((line) =>
          line.includes(
            "nothing arrived on it for 2000ms, though the executor sends a heartbeat more often",
          ),
        ),
    );
    const done = await settled(queue, job.id, "completed");
    checkEqual("the job still completed", done.returnValue, { width: 2 });
    check(
      "the lost session was counted",
      (worker.target.remote?.sessions?.lost ?? 0) >= 1,
      worker.target.remote?.sessions,
    );
  }

  step("6. A draining executor takes no new invoke on its sessions");
  {
    const { worker, queue } = workerOf();
    workers.push(worker);
    const warmup = await queue.add("resize", { width: 1 });
    await settled(queue, warmup.id, "completed");
    const slow = await queue.add("resize", { width: 2, slowMs: 1_000 });
    await waitFor(
      "the slow job to start",
      async () => (await queue.getJob(slow.id))?.state === "active",
    );
    await Bun.sleep(100);
    // New sessions go to a second executor; the first drains.
    current = createRemoteExecutor({
      secret,
      name: "media-executor-2",
      handlers: {
        // The conformance kit's one cooperating handler (step 8).
        echo: (job) => job.data,
        resize: async () => ({ width: "second" }),
      },
    });
    const drained = first.drain({ graceMs: 5_000 });
    const next = await queue.add("resize", { width: 3 });
    checkEqual(
      "the next job ran on a fresh session, on the second executor",
      (await settled(queue, next.id, "completed")).returnValue,
      { width: "second" },
    );
    checkEqual(
      "the running one finished on the first",
      (await settled(queue, slow.id, "completed")).returnValue,
      { width: 2 },
    );
    await drained;
    const readiness = await first.readiness();
    show("first.readiness()", readiness);
    checkEqual(
      "the first says it is draining",
      [readiness.ready, readiness.reason],
      [false, "draining"],
    );
    checkEqual("no failure was counted", worker.target.remote?.failures, 0);
  }

  step("7. The wrong key: the executor refuses the hello");
  {
    const from = logs.length;
    const name = `media-${++queues}`;
    const worker = jobs.remoteWorker(
      name,
      {
        provider: webSocketExecute({ region: "local" }),
        url,
        secret: "another-secret-not-a-real-one-0123456789",
        health: { canary: false, readinessIntervalMs: 0 },
      },
      { pollInterval: 10, maxBlock: 20 },
    );
    void worker.run();
    workers.push(worker);
    await jobs.queue(name).add("resize", { width: 1 });
    await waitFor("the refusal", () =>
      logs.slice(from).some((line) => line.includes("refused the session")),
    );
    const alert = logs
      .slice(from)
      .find((line) => line.includes("refused the session"));
    show("alert", alert);
    check(
      "the alert names the key",
      alert?.includes(
        "it refused the session's hello (SIGNATURE_INVALID): the two sides do not share the key",
      ) === true,
      alert,
    );
    await worker.close({ force: true });
  }

  step("8. Both conformance kits: the provider's and the executor's");
  {
    // A session facet: the kit checks its shape and its limits against the
    // platform's, and leaves the frames to steps 1 to 7.
    const limits = { maxDurationMs: 60_000, maxMessageBytes: 1_000_000 };
    const platform = fakeExecutePlatform({ limits });
    try {
      const host = await runExecuteConformance(webSocketExecute, {
        config: { region: "local" },
        platform,
      });
      show(
        "host kit",
        host.checks.map((c) => `${c.status} ${c.id}`),
      );
      check(
        "runExecuteConformance: the provider conforms",
        host.ok && !host.checks.some((c) => c.status === "fail"),
        host.toMarkdown(),
      );
      // The control: the same facet, claiming an hour the platform does not give.
      const overclaims = defineComputeProvider<{ region: string }>({
        ...webSocketExecute.definition,
        execute: (config, setup) => {
          const facet = webSocketExecute.definition.execute!(config, setup);
          return {
            ...facet,
            capabilities: { ...facet.capabilities, maxDurationMs: 3_600_000 },
          };
        },
      });
      const claimed = await runExecuteConformance(overclaims, {
        config: { region: "local" },
        platform,
      });
      const failedIds = claimed.checks
        .filter((c) => c.status === "fail")
        .map((c) => c.id);
      check(
        "the control: a facet that claims an hour fails execute.limits.declared",
        !claimed.ok && failedIds.includes("execute.limits.declared"),
        failedIds,
      );
    } finally {
      await platform.close();
    }
    // The executor kit speaks HTTP, so it runs on the executor's own fetch
    // handler, the one behind these sessions.
    const executorKit = await conformRemoteExecutor({
      url,
      fetch: current,
      secret,
      echoName: "echo",
    });
    check(
      "conformRemoteExecutor: the executor conforms",
      executorKit.ok,
      executorKit.toMarkdown(),
    );
    // The control: every answer re-encoded on its way back.
    const changed = await conformRemoteExecutor({
      url,
      fetch: async (request: Request) => {
        const real = await current(request);
        const text = await real.text();
        let again = text;
        try {
          again = JSON.stringify(JSON.parse(text), null, 2);
        } catch {}
        return new Response(again, {
          status: real.status,
          headers: real.headers,
        });
      },
      secret,
      echoName: "echo",
    });
    check(
      "the control: an answer re-encoded on its way back does not conform",
      !changed.ok,
      changed.checks.filter((c) => c.status === "fail").map((c) => c.id),
    );
  }
} finally {
  await Promise.all(workers.map((worker) => worker.close({ force: true })));
  await jobs.purge();
  await jobs.close();
  await server.stop(true);
}

summary();
process.exit(process.exitCode ?? 0);
