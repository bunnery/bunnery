/**
 * A remote worker over WebSockets: `serveWebSocket` on the executor's side,
 * a `ws:` url or `wsExecute` on the worker's.
 *
 * ```bash
 * bun 09-integrations/remote-worker-websocket.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/remote-worker-websocket.ts
 * ```
 *
 * One socket carries one session, and every attempt the worker sends over
 * it. The upgrade names the subprotocol `bun-jobs.v1` and is signed as the
 * handshake's `GET` is, so the server refuses an unsigned or replayed one
 * before any socket opens. On a real network the url is `wss:`; `ws:` is
 * accepted only to a loopback address, as here.
 *
 * It checks:
 *
 * - a plain `ws:` url runs jobs over one session, on the `ws` binding;
 * - `wsExecute({ url, headers })` does the same, with a platform's header
 *   on the upgrade, and a `ws+unix:` url reaches an executor on a Unix
 *   socket;
 * - the server refuses an unsigned or replayed upgrade with `401`, answers
 *   a plain request to the mount with `426`, and `/healthz` on the side;
 * - cut sockets are resumed: the server stopped at once and started again
 *   with the same executor, the session carries on, counted `resumed`;
 * - a graceful stop closes each socket with `4503`;
 * - what `serveWebSocket`, `wsExecute` and the url refuse.
 */
import type { RemoteWebSocketServer } from "@bunnery/jobs/remote/serve";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { BunJobs, ConfigError, createDriver } from "@bunnery/jobs";
import { wsExecute } from "@bunnery/jobs/providers/ws";
import { createRemoteExecutor, signEnvelope } from "@bunnery/jobs/remote";
import { serveWebSocket } from "@bunnery/jobs/remote/serve";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("A remote worker over WebSockets");

// Both ends hold the same key, at least 32 bytes: `openssl rand -base64 48`.
const secret = "example-secret-not-a-real-one-0123456789";

/** How many times the handler started, and a gate it can wait on. */
const runs = { count: 0, gate: Promise.resolve() };
const executor = createRemoteExecutor({
  secret,
  name: "media-executor",
  handlers: {
    resize: async (job) => {
      runs.count += 1;
      await runs.gate;
      return { width: (job.data as { width: number }).width };
    },
  },
});

const servers: RemoteWebSocketServer[] = [];
/** Serves the executor on loopback, at `/bun-jobs`. */
function serve(port = 0): RemoteWebSocketServer {
  const server = serveWebSocket(executor, {
    port,
    hostname: "127.0.0.1",
    path: "/bun-jobs",
  });
  servers.push(server);
  return server;
}

const jobs = new BunJobs({
  namespace: exampleNamespace("remote-worker-websocket"),
  driver: createDriver(exampleDriver()),
  logger: () => {},
});

let queues = 0;
/** A fresh queue and its remote worker over `target`. */
function workerOf(target: Record<string, unknown>) {
  const name = `media-${++queues}`;
  const worker = jobs.remoteWorker(
    name,
    {
      secret,
      health: { canary: false, readinessIntervalMs: 0 },
      heartbeat: { keepaliveMs: 1_000 },
      ...target,
    } as never,
    { pollInterval: 10, maxBlock: 20 },
  );
  void worker.run();
  return { worker, queue: jobs.queue(name) };
}

/** Runs one job and resolves its stored record once completed. */
async function runOne(queue: ReturnType<typeof jobs.queue>, width: number) {
  const job = await queue.add("resize", { width });
  await waitFor(
    `job ${job.id} completed`,
    async () => (await queue.getJob(job.id))?.state === "completed",
    { timeout: 20_000 },
  );
  return (await queue.getJob(job.id))!;
}

/** The headers of a signed upgrade, as a worker sends them. */
async function signed(): Promise<Record<string, string>> {
  const id = `op-${crypto.randomUUID()}`;
  return {
    "bun-jobs-protocol": "1",
    "bun-jobs-id": id,
    "bun-jobs-signature": await signEnvelope(null, {
      direction: "request",
      secret,
      id,
    }),
  };
}

/** The status the server answers an upgrade with, asked with `fetch`. */
async function upgradeStatus(
  url: URL,
  headers: Record<string, string>,
): Promise<number> {
  const response = await fetch(url.href.replace(/^ws/, "http"), {
    headers: {
      ...headers,
      upgrade: "websocket",
      connection: "Upgrade",
      "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
      "sec-websocket-version": "13",
      "sec-websocket-protocol": "bun-jobs.v1",
    },
  });
  await response.body?.cancel();
  return response.status;
}

const workers: { close: (options?: { force?: boolean }) => Promise<void> }[] =
  [];
const dir = mkdtempSync(join(tmpdir(), "remote-ws-"));

try {
  const server = serve();
  show("executor at", server.url.href);

  step("1. A plain ws: url: one session, every job over it");
  {
    const { worker, queue } = workerOf({ url: server.url.href });
    workers.push(worker);
    const first = await runOne(queue, 640);
    const second = await runOne(queue, 320);
    checkEqual(
      "the handler's results",
      [first.returnValue, second.returnValue],
      [{ width: 640 }, { width: 320 }],
    );
    checkEqual("the binding", worker.target.remote?.binding, "ws");
    checkEqual("one session", worker.target.remote?.sessions, {
      open: 1,
      resumed: 0,
      lost: 0,
    });
  }

  step("2. wsExecute with a platform's header, and a ws+unix: url");
  {
    const { worker, queue } = workerOf({
      provider: wsExecute({
        url: server.url.href,
        headers: { "x-platform-token": "placeholder-not-a-real-token" },
      }),
    });
    workers.push(worker);
    checkEqual("wsExecute", (await runOne(queue, 160)).returnValue, {
      width: 160,
    });
    const local = serveWebSocket(executor, { unix: join(dir, "media.sock") });
    servers.push(local);
    show("unix executor at", local.url.href);
    const unix = workerOf({ url: local.url.href });
    workers.push(unix.worker);
    checkEqual(
      "over the Unix socket",
      (await runOne(unix.queue, 80)).returnValue,
      {
        width: 80,
      },
    );
  }

  step("3. The upgrade: signed or refused; the probes on the side");
  {
    const headers = await signed();
    // The control first: a signed upgrade opens.
    const opened = await new Promise<boolean>((resolve) => {
      const ws = new WebSocket(server.url.href, {
        headers,
        protocols: ["bun-jobs.v1"],
      } as unknown as string[]);
      ws.addEventListener("open", () => {
        ws.close();
        resolve(true);
      });
      ws.addEventListener("error", () => resolve(false));
    });
    check("a signed upgrade opens", opened);
    checkEqual(
      "the same upgrade again: replayed",
      await upgradeStatus(server.url, headers),
      401,
    );
    checkEqual("an unsigned upgrade", await upgradeStatus(server.url, {}), 401);
    const http = server.url.href.replace(/^ws/, "http");
    checkEqual("a plain request to the mount", (await fetch(http)).status, 426);
    checkEqual(
      "/healthz",
      (await fetch(new URL("/healthz", http))).status,
      200,
    );
  }

  step("4. Sockets cut: the sessions resume on the server started again");
  {
    const { worker, queue } = workerOf({ url: server.url.href });
    workers.push(worker);
    const port = server.port!;
    const release = Promise.withResolvers<void>();
    runs.count = 0;
    runs.gate = release.promise;
    const job = await queue.add("resize", { width: 1024 });
    await waitFor("the handler to start", () => runs.count === 1);
    await server.stop(true);
    servers.splice(servers.indexOf(server), 1);
    serve(port);
    release.resolve();
    await waitFor(
      "the job completed",
      async () => (await queue.getJob(job.id))?.state === "completed",
      { timeout: 20_000 },
    );
    checkEqual("the handler ran once", runs.count, 1);
    show("sessions", worker.target.remote?.sessions);
    check(
      "counted resumed, nothing lost",
      (worker.target.remote?.sessions?.resumed ?? 0) >= 1 &&
        worker.target.remote?.sessions?.lost === 0,
      worker.target.remote?.sessions,
    );
  }

  step("5. A graceful stop closes each socket with 4503");
  {
    const last = servers.at(-1)!;
    const code = new Promise<number>((resolve) => {
      void signed().then((headers) => {
        const ws = new WebSocket(last.url.href, {
          headers,
          protocols: ["bun-jobs.v1"],
        } as unknown as string[]);
        ws.addEventListener("close", (event) => resolve(event.code));
      });
    });
    await Bun.sleep(100);
    await last.stop();
    servers.splice(servers.indexOf(last), 1);
    checkEqual("its close code", await code, 4503);
  }

  step("6. What is refused");
  {
    const refused = (make: () => unknown): string => {
      try {
        make();
        return "accepted";
      } catch (error) {
        return error instanceof ConfigError ? error.message : String(error);
      }
    };
    const plain = refused(() =>
      jobs.remoteWorker("refused", {
        url: "ws://media.example.com/jobs",
        secret,
      }),
    );
    show("ws: to another host", plain);
    check(
      "ws: only to a loopback address",
      plain.includes("url must be wss: unless it is a loopback address"),
      plain,
    );
    const size = refused(() =>
      serveWebSocket(executor, { port: 0, maxMessageBytes: 1_000 }),
    );
    check(
      "maxMessageBytes from 64 KiB",
      size.includes("maxMessageBytes must be a whole number from 65536"),
      size,
    );
    const header = refused(() =>
      wsExecute({
        url: "wss://media.example.com/jobs",
        headers: { "bun-jobs-signature": "x" },
      }),
    );
    check(
      "the signature header is the worker's",
      header.includes("headers cannot set bun-jobs-signature"),
      header,
    );
  }
} finally {
  await Promise.all(workers.map((worker) => worker.close({ force: true })));
  await jobs.purge();
  await jobs.close();
  await Promise.all(servers.map((server) => server.stop(true)));
  rmSync(dir, { recursive: true, force: true });
}

summary();
process.exit(process.exitCode ?? 0);
