/**
 * Resuming a remote worker's session after its channel drops.
 *
 * ```bash
 * bun 09-integrations/remote-session-resume.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/remote-session-resume.ts
 * ```
 *
 * A session outlives its channel. When the WebSocket under it drops, the
 * worker opens a new one and its `hello` names the session and the last
 * frame it received; the executor answers that it resumed it, and each side
 * sends again what the other had not received. The attempt runs on, once,
 * and its outcome arrives on the new channel. That needs a provider whose
 * channel is `resumable` (a new socket reaches the same executor), and an
 * executor that still holds the session: `resultRetentionMs` (10 minutes by
 * default).
 *
 * It checks:
 *
 * - a channel cut while a job runs is resumed: the job completes with the
 *   handler run once, the outcome the cut lost arrives on the new channel,
 *   and the record counts `resumed: 1`, `lost: 0`;
 * - an executor that no longer holds the session (here a restart) answers
 *   with a new one: the worker asks `status` about the attempt, the
 *   executor's store says it is done, and the job completes from that
 *   answer, counted `lost: 1`;
 * - over a provider whose channel is not resumable, the same cut loses the
 *   session at once, and the job completes through `status` the same way;
 * - the options' bounds: `resumeBufferBytes`, `resultRetentionMs` and
 *   `heartbeat.resumeWindowMs` refused out of range.
 */
import type { DuplexSession, TransportClose } from "@bunnery/jobs/provider";
import type {
  ExecutorSessionIO,
  RemoteExecutor,
  RemoteExecutorStore,
} from "@bunnery/jobs/remote";
import type { ServerWebSocket } from "bun";
import process from "node:process";
import { BunJobs, ConfigError, createDriver } from "@bunnery/jobs";
import { defineComputeProvider } from "@bunnery/jobs/provider";
import {
  createRemoteExecutor,
  createRemoteExecutorStore,
} from "@bunnery/jobs/remote";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("Resuming a remote worker's session");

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

// --- the executor's side ----------------------------------------------------

/** How many times the handler started, and a gate it waits on. */
const runs = { count: 0 };
let gate = Promise.withResolvers<void>();

/** The store outcomes survive in, shared across the "restart" of step 2. */
const store: RemoteExecutorStore = createRemoteExecutorStore();

/** A fresh executor: the same handlers and store, none of the sessions. */
function executorOf(): RemoteExecutor {
  return createRemoteExecutor({
    secret,
    name: "media-executor",
    store,
    handlers: {
      resize: async (job) => {
        runs.count += 1;
        await job.updateProgress(10);
        await gate.promise;
        await job.updateProgress(90);
        return { width: (job.data as { width: number }).width };
      },
    },
  });
}
let executor = executorOf();

/** What each socket holds. */
interface SocketData {
  /** Its inbound frames. */
  inbound: ReturnType<typeof inbox>;
}
/** The sockets open now, to cut them. */
const sockets = new Set<ServerWebSocket<SocketData>>();
/** Every outcome frame the executor sent, as text, by socket number. */
const outcomes: { socket: number; text: string }[] = [];
let accepted = 0;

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
      sockets.add(ws);
      const socket = ++accepted;
      const io: ExecutorSessionIO = {
        capabilities: { encoding: "text" },
        label: `ws#${socket}`,
        send: async (frame) => {
          const text = new TextDecoder().decode(frame);
          if (text.includes('"op":"result"')) {
            outcomes.push({ socket, text });
          }
          ws.send(text);
        },
        frames: ws.data.inbound.frames(),
        close: async (options) => {
          ws.close(4000, options?.reason ?? "");
        },
      };
      executor.acceptSession(io);
    },
    message(ws, message) {
      ws.data.inbound.push(
        typeof message === "string"
          ? new TextEncoder().encode(message)
          : new Uint8Array(message),
      );
    },
    close(ws) {
      sockets.delete(ws);
      ws.data.inbound.end();
    },
  },
});
const url = `http://127.0.0.1:${server.port}/jobs`;

/** Cuts every open socket, as a network failure would. */
function cut(): void {
  for (const ws of sockets) {
    ws.terminate();
  }
}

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

/** A WebSocket provider; `resumable` says a new socket reaches the same executor. */
function webSocketProvider(resumable: boolean) {
  return defineComputeProvider<{ region: string }>({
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
        // One server here, so a new socket always reaches it; behind a load
        // balancer, only with a sticky route.
        resumable,
        maxDurationMs: 60_000,
      },
      open: async (ctx) => await openWebSocket(ctx.endpoint.url),
    }),
  })({ region: "local" });
}

const jobs = new BunJobs({
  namespace: exampleNamespace("remote-session-resume"),
  driver: createDriver(exampleDriver()),
  logger: () => {},
});

let queues = 0;
/** A fresh queue and its remote worker. */
function workerOf(resumable: boolean) {
  const name = `media-${++queues}`;
  const worker = jobs.remoteWorker(
    name,
    {
      provider: webSocketProvider(resumable),
      url,
      secret,
      health: { canary: false, readinessIntervalMs: 0 },
      heartbeat: { keepaliveMs: 1_000 },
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

/** Runs one job, cutting the channel while it runs; `between` runs during the cut. */
async function cutWhileRunning(
  queue: ReturnType<typeof jobs.queue>,
  width: number,
  between: () => void = () => {},
) {
  runs.count = 0;
  gate = Promise.withResolvers<void>();
  const job = await queue.add("resize", { width });
  await waitFor("the handler to start", () => runs.count === 1);
  await Bun.sleep(50);
  cut();
  between();
  gate.resolve();
  return await settled(queue, job.id, "completed");
}

const workers: { close: (options?: { force?: boolean }) => Promise<void> }[] =
  [];

try {
  step("1. A channel cut while a job runs: the session is resumed");
  {
    const { worker, queue } = workerOf(true);
    workers.push(worker);
    const before = accepted;
    const done = await cutWhileRunning(queue, 640);
    checkEqual("the handler's result", done.returnValue, { width: 640 });
    checkEqual("the handler ran once", runs.count, 1);
    checkEqual("its last progress arrived", done.progress, 90);
    show("sessions", worker.target.remote?.sessions);
    checkEqual(
      "the record counts it resumed, nothing lost",
      worker.target.remote?.sessions,
      { open: 1, resumed: 1, lost: 0 },
    );
    check(
      "the outcome arrived on the second socket",
      outcomes.some((entry) => entry.socket > before + 1),
      outcomes.map((entry) => entry.socket),
    );
  }

  step("2. An executor that restarted: a new session, and status settles it");
  {
    const { worker, queue } = workerOf(true);
    workers.push(worker);
    const done = await cutWhileRunning(queue, 320, () => {
      // A new executor process: the same store, none of the sessions.
      executor = executorOf();
    });
    checkEqual("the result, from the store's answer", done.returnValue, {
      width: 320,
    });
    checkEqual("the handler ran once", runs.count, 1);
    show("sessions", worker.target.remote?.sessions);
    checkEqual(
      "the record counts the session lost",
      [
        worker.target.remote?.sessions?.resumed,
        worker.target.remote?.sessions?.lost,
      ],
      [0, 1],
    );
  }

  step(
    "3. A provider whose channel is not resumable loses the session at once",
  );
  {
    const { worker, queue } = workerOf(false);
    workers.push(worker);
    const done = await cutWhileRunning(queue, 160);
    checkEqual("the result, through status", done.returnValue, { width: 160 });
    checkEqual("the handler ran once", runs.count, 1);
    checkEqual(
      "no resume tried: counted lost",
      [
        worker.target.remote?.sessions?.resumed,
        worker.target.remote?.sessions?.lost,
      ],
      [0, 1],
    );
  }

  step("4. The options' bounds");
  {
    const refused = (make: () => unknown): string => {
      try {
        make();
        return "accepted";
      } catch (error) {
        return error instanceof ConfigError ? error.message : String(error);
      }
    };
    const buffer = refused(() =>
      createRemoteExecutor({
        secret,
        handlers: { resize: async () => 1 },
        resumeBufferBytes: 1_000,
      }),
    );
    show("resumeBufferBytes: 1000", buffer);
    check(
      "resumeBufferBytes is at least 64 KiB",
      buffer.includes("resumeBufferBytes must be a whole number from 65536"),
      buffer,
    );
    const retention = refused(() =>
      createRemoteExecutor({
        secret,
        handlers: { resize: async () => 1 },
        resultRetentionMs: 100,
      }),
    );
    check(
      "resultRetentionMs is at least 1 s",
      retention.includes("resultRetentionMs must be a whole number from 1000"),
      retention,
    );
    const window = refused(() =>
      jobs.remoteWorker("bounds", {
        provider: webSocketProvider(true),
        url,
        secret,
        heartbeat: { resumeWindowMs: 700_000 },
      } as never),
    );
    show("heartbeat.resumeWindowMs: 700000", window);
    check(
      "heartbeat.resumeWindowMs is at most 10 minutes",
      window.includes("heartbeat.resumeWindowMs must be at most 600000"),
      window,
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
