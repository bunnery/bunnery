/**
 * Executors that dial in (`ws-reverse`): the remote worker listens, and an
 * executor with no inbound path (behind NAT, ingress off) dials out to it
 * with `dialWebSocket`.
 *
 * ```bash
 * bun 09-integrations/remote-worker-websocket-reverse.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/remote-worker-websocket-reverse.ts
 * ```
 *
 * The worker names an address in `listen` instead of a `url`; each executor
 * sends a signed `hello` with what it runs and its capacity, and the worker
 * pushes attempts down the sockets the executor opened. On a real network
 * the address is `wss:` with a certificate; `ws:` is accepted only on a
 * loopback address, as here.
 *
 * It checks:
 *
 * - a worker with `listen` claims nothing while no executor is connected;
 *   `/readyz` on the executor's `healthPort` is `503` until it connects;
 * - once `dialWebSocket` connects, the jobs run, on the `ws-reverse`
 *   binding, and `/readyz` is `200`;
 * - several sessions from one executor count its capacity once;
 * - behind a shared address (a relay standing in for a load balancer), a
 *   cut relay is survived: the executor resumes at the worker's own address
 *   (`advertise`), and the running job completes, run once;
 * - a worker that lists its `executors` refuses another name with `4403`
 *   (`EXECUTOR_UNKNOWN`), which the executor logs;
 * - `wsListen({ listen })` carries the address in the provider instead;
 * - `stop()` drains: the running job finishes and is delivered first;
 * - what `dialWebSocket` refuses.
 */
import type { RemoteDialer } from "@bunnery/jobs/remote/serve";
import type { Socket, TCPSocketListener } from "bun";
import process from "node:process";
import { BunJobs, ConfigError, createDriver } from "@bunnery/jobs";
import { wsListen } from "@bunnery/jobs/providers/ws";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { dialWebSocket } from "@bunnery/jobs/remote/serve";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("Executors that dial in: ws-reverse");

// Both ends hold the same key, at least 32 bytes: `openssl rand -base64 48`.
const secret = "example-secret-not-a-real-one-0123456789";

/** A port nothing listens on yet, on loopback. */
function freePort(): number {
  const probe = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data() {} },
  });
  const { port } = probe;
  probe.stop(true);
  return port;
}

/**
 * A TCP relay in front of `port`, standing in for a load balancer: what
 * the executors dial. `cut()` drops every connection and stops listening.
 */
function relay(port: number) {
  const live = new Set<Socket<{ peer?: Socket<unknown> }>>();
  const listener: TCPSocketListener<{ peer?: Socket<unknown> }> = Bun.listen<{
    peer?: Socket<unknown>;
  }>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(down) {
        live.add(down);
        const held: Uint8Array[] = [];
        down.data = {};
        void Bun.connect({
          hostname: "127.0.0.1",
          port,
          socket: {
            open(up) {
              down.data.peer = up;
              for (const chunk of held.splice(0)) {
                up.write(chunk);
              }
            },
            data(_up, chunk) {
              down.write(chunk);
            },
            close() {
              down.end();
            },
          },
        });
        (down.data as { held?: Uint8Array[] }).held = held;
      },
      data(down, chunk) {
        const { peer } = down.data;
        if (peer === undefined) {
          (down.data as { held?: Uint8Array[] }).held?.push(chunk);
        } else {
          peer.write(chunk);
        }
      },
      close(down) {
        live.delete(down);
        down.data.peer?.end();
      },
    },
  });
  return {
    url: `ws://127.0.0.1:${listener.port}/bun-jobs`,
    cut: () => {
      listener.stop(true);
      for (const socket of live) {
        socket.data.peer?.terminate();
        socket.terminate();
      }
    },
  };
}

/** How many times the handler started, and a gate it can wait on. */
const runs = { count: 0, gate: Promise.resolve() };
/** What the executors logged, for the refusal they name. */
const logged: string[] = [];
/**
 * An executor, one per step: `stop()` drains the executor it dials for,
 * and a drained executor takes no new session.
 */
function executorOf() {
  return createRemoteExecutor({
    secret,
    name: "media-executor",
    maxConcurrency: 2,
    onLog: (_level, message) => logged.push(message),
    handlers: {
      resize: async (job) => {
        runs.count += 1;
        await runs.gate;
        return { width: (job.data as { width: number }).width };
      },
    },
  });
}

const jobs = new BunJobs({
  namespace: exampleNamespace("remote-worker-websocket-reverse"),
  driver: createDriver(exampleDriver()),
  logger: () => {},
});

let queues = 0;
/** A fresh queue and its listening remote worker. */
function workerOf(target: Record<string, unknown>) {
  const name = `media-${++queues}`;
  const worker = jobs.remoteWorker(
    name,
    {
      secret,
      health: { canary: false, readinessIntervalMs: 0 },
      ...target,
    },
    { pollInterval: 10, maxBlock: 20, concurrency: 8 },
  );
  void worker.run();
  return { worker, queue: jobs.queue(name) };
}

/** Waits for `id` to complete and resolves its stored record. */
async function completed(queue: ReturnType<typeof jobs.queue>, id: string) {
  await waitFor(
    `job ${id} completed`,
    async () => (await queue.getJob(id))?.state === "completed",
    { timeout: 20_000 },
  );
  return (await queue.getJob(id))!;
}

const workers: { close: (options?: { force?: boolean }) => Promise<void> }[] =
  [];
const dialers: RemoteDialer[] = [];
/** Dials, and stops the dialler at the end. */
function dial(options: Parameters<typeof dialWebSocket>[1]): RemoteDialer {
  const dialer = dialWebSocket(executorOf(), options);
  dialers.push(dialer);
  return dialer;
}

try {
  step("1. A listening worker claims nothing until an executor dials in");
  {
    const address = `ws://127.0.0.1:${freePort()}/bun-jobs`;
    const { worker, queue } = workerOf({ listen: address });
    workers.push(worker);
    show("the worker listens at", address);
    const job = await queue.add("resize", { width: 640 });
    await Bun.sleep(200);
    checkEqual(
      "no executor: the job waits",
      (await queue.getJob(job.id))?.state,
      "waiting",
    );

    // An executor dialling an address nothing listens on is not ready.
    const healthPort = freePort();
    const nowhere = dial({
      url: `ws://127.0.0.1:${freePort()}/bun-jobs`,
      healthPort,
    });
    const notReady = await fetch(`http://127.0.0.1:${healthPort}/readyz`);
    checkEqual("/readyz while not connected", notReady.status, 503);
    show("its answer", await notReady.json());
    await nowhere.stop(true);

    const dialer = dial({ url: address, healthPort });
    await waitFor("the executor connected", () => dialer.connected);
    checkEqual("the job ran", (await completed(queue, job.id)).returnValue, {
      width: 640,
    });
    checkEqual("the binding", worker.target.remote?.binding, "ws-reverse");
    const ready = await fetch(`http://127.0.0.1:${healthPort}/readyz`);
    checkEqual("/readyz while connected", ready.status, 200);
    await ready.body?.cancel();
    await dialer.stop();
    checkEqual("stopped: not connected", dialer.connected, false);
  }

  step("2. Several sessions from one executor count its capacity once");
  {
    const address = `ws://127.0.0.1:${freePort()}/bun-jobs`;
    const { worker, queue } = workerOf({ listen: address });
    workers.push(worker);
    const release = Promise.withResolvers<void>();
    runs.count = 0;
    runs.gate = release.promise;
    const dialer = dial({ url: address, sessions: 3 });
    await waitFor("three sessions", () => dialer.sessions === 3);
    const added = await Promise.all(
      [1, 2, 3, 4].map((width) => queue.add("resize", { width })),
    );
    await waitFor("two running", () => runs.count === 2);
    await Bun.sleep(200);
    checkEqual("its maxConcurrency of 2, not 2 × 3", runs.count, 2);
    release.resolve();
    for (const job of added) {
      await completed(queue, job.id);
    }
    checkEqual(
      "one worker session per socket",
      worker.target.remote?.sessions?.open,
      3,
    );
    await dialer.stop();
  }

  step("3. Behind a shared address: a cut survived at the worker's own");
  {
    const port = freePort();
    const own = `ws://127.0.0.1:${port}/bun-jobs`;
    const shared = relay(port);
    const { worker, queue } = workerOf({
      listen: { url: own, advertise: own },
    });
    workers.push(worker);
    const release = Promise.withResolvers<void>();
    runs.count = 0;
    runs.gate = release.promise;
    const dialer = dial({ url: shared.url });
    const job = await queue.add("resize", { width: 1024 });
    await waitFor("the handler to start", () => runs.count === 1);
    shared.cut();
    show("the relay is cut", shared.url);
    await waitFor("the socket dropped", () => !dialer.connected);
    await waitFor("connected again", () => dialer.connected, {
      timeout: 15_000,
    });
    release.resolve();
    checkEqual(
      "the job completed",
      (await completed(queue, job.id)).returnValue,
      { width: 1024 },
    );
    checkEqual("the handler ran once", runs.count, 1);
    show("sessions", worker.target.remote?.sessions);
    checkEqual(
      "resumed at the worker's own address",
      worker.target.remote?.sessions?.resumed,
      1,
    );
    await dialer.stop();
  }

  step("4. A name the worker does not list is refused with 4403");
  {
    const address = `ws://127.0.0.1:${freePort()}/bun-jobs`;
    const { worker } = workerOf({
      listen: { url: address, executors: ["media-executor"] },
    });
    workers.push(worker);
    logged.length = 0;
    const intruder = dial({ url: address, name: "intruder" });
    await waitFor("the refusal logged", () =>
      logged.some((line) => line.includes("EXECUTOR_UNKNOWN")),
    );
    show(
      "the executor logged",
      logged.find((line) => line.includes("EXECUTOR_UNKNOWN")),
    );
    checkEqual("refused: not connected", intruder.connected, false);
    await intruder.stop(true);
    // The control: its own name is on the list.
    const named = dial({ url: address });
    await waitFor("the listed name connected", () => named.connected);
    await named.stop();
  }

  step("5. wsListen: the address in the provider; stop() drains");
  {
    const address = `ws://127.0.0.1:${freePort()}/bun-jobs`;
    const { worker, queue } = workerOf({
      provider: wsListen({ listen: address }),
    });
    workers.push(worker);
    const release = Promise.withResolvers<void>();
    runs.count = 0;
    runs.gate = release.promise;
    const dialer = dial({ url: address });
    const job = await queue.add("resize", { width: 2048 });
    await waitFor("the handler to start", () => runs.count === 1);
    let stopped = false;
    const stopping = dialer.stop().then(() => {
      stopped = true;
    });
    await Bun.sleep(150);
    checkEqual("stop() waits for the running job", stopped, false);
    release.resolve();
    await stopping;
    checkEqual(
      "delivered before the socket closed",
      (await completed(queue, job.id)).returnValue,
      { width: 2048 },
    );
  }

  step("6. What dialWebSocket refuses");
  {
    const other = executorOf();
    const refused = (make: () => unknown): string => {
      try {
        make();
        return "accepted";
      } catch (error) {
        return error instanceof ConfigError ? error.message : String(error);
      }
    };
    const plain = refused(() =>
      dialWebSocket(other, { url: "ws://jobs.example.com/bun-jobs" }),
    );
    show("ws: to another host", plain);
    check(
      "ws: only to a loopback address",
      plain.includes("url must be wss: unless it is a loopback address"),
      plain,
    );
    const sessions = refused(() =>
      dialWebSocket(other, {
        url: "wss://jobs.example.com/bun-jobs",
        sessions: 0,
      }),
    );
    check(
      "sessions from 1 to 64",
      sessions.includes("sessions must be a whole number from 1 to 64"),
      sessions,
    );
    const header = refused(() =>
      dialWebSocket(other, {
        url: "wss://jobs.example.com/bun-jobs",
        headers: { "sec-websocket-protocol": "x" },
      }),
    );
    check(
      "the subprotocol is the dialler's",
      header.includes("headers cannot set sec-websocket-protocol"),
      header,
    );
  }
} finally {
  await Promise.all(dialers.map((dialer) => dialer.stop(true)));
  await Promise.all(workers.map((worker) => worker.close({ force: true })));
  await jobs.purge();
  await jobs.close();
}

summary();
process.exit(process.exitCode ?? 0);
