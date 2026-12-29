/**
 * The `ws-reverse` binding: a remote worker listens with `Bun.serve`, and
 * executors dial in over WebSockets with the subprotocol `bun-jobs.v1`. A
 * plain `listen` address picks it, and so does `wsListen`. The executor is
 * the hand-written one of `helpers/dialIn.ts` over a real WebSocket client,
 * so what is tested is the listener's socket handling and the session over
 * it.
 */

import type { DuplexSession, TransportClose } from "../../lib/provider/index";
import { getPort, noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { BunJobs, MemoryDriver } from "../../lib/index";
import { wsListen } from "../../lib/providers/ws";
import { WS_CLOSE, WS_SUBPROTOCOL } from "../../lib/providers/ws/protocol";
import { testNamespace, waitFor } from "../helpers";
import { dialIn } from "../helpers/dialIn";
import { SECRET } from "../helpers/remoteExecutor";

const open: { jobs: BunJobs[]; sockets: WebSocket[] } = {
  jobs: [],
  sockets: [],
};

afterEach(async () => {
  for (const socket of open.sockets) {
    socket.close();
  }
  await Promise.all(open.jobs.map((jobs) => jobs.close()));
  open.jobs = [];
  open.sockets = [];
});

function context() {
  const jobs = new BunJobs({
    namespace: testNamespace("rwl"),
    driver: new MemoryDriver(),
    logger: noopLogger,
  });
  open.jobs.push(jobs);
  return jobs;
}

/** An executor's side of a WebSocket: what `dialIn` drives. */
async function connect(
  url: string,
  protocols: string[] = [WS_SUBPROTOCOL],
): Promise<{
  executor: Pick<DuplexSession, "send" | "frames">;
  socket: WebSocket;
  closed: Promise<TransportClose>;
}> {
  const socket = new WebSocket(url, protocols);
  open.sockets.push(socket);
  const items: Uint8Array[] = [];
  let wake: (() => void) | undefined;
  let ended = false;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const closed = new Promise<TransportClose>((resolve) => {
    socket.addEventListener("close", (event) => {
      ended = true;
      wake?.();
      resolve({
        clean: event.code === 1000,
        code: event.code,
        reason: event.reason,
      });
    });
  });
  socket.addEventListener("message", (event) => {
    items.push(encoder.encode(String(event.data)));
    wake?.();
  });
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve(), { once: true });
    socket.addEventListener("error", () => reject(new Error("no socket")), {
      once: true,
    });
  });
  async function* frames(): AsyncGenerator<Uint8Array> {
    for (;;) {
      const next = items.shift();
      if (next !== undefined) {
        yield next;
      } else if (ended) {
        return;
      } else {
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        wake = undefined;
      }
    }
  }
  return {
    executor: {
      send: async (frame) => {
        socket.send(decoder.decode(frame));
      },
      frames: frames(),
    },
    socket,
    closed,
  };
}

async function address(path = "/jobs"): Promise<string> {
  return `ws://127.0.0.1:${await getPort()}${path}`;
}

/** Waits until something accepts connections at `url`. */
async function listeningAt(url: string): Promise<void> {
  const http = url.replace(/^ws/, "http");
  await waitFor(
    async () => {
      try {
        await fetch(http);
        return true;
      } catch {
        return false;
      }
    },
    { timeout: 5_000, message: () => `nothing listens at ${url}` },
  );
}

function worker(
  jobs: BunJobs,
  target: Record<string, unknown>,
): ReturnType<BunJobs["remoteWorker"]> {
  return jobs.remoteWorker(
    "media",
    {
      secret: SECRET,
      health: { canary: false, readinessIntervalMs: 0 },
      ...target,
    } as never,
    { pollInterval: 5, maxBlock: 10, lockDuration: 2_000, concurrency: 4 },
  );
}

async function completed(jobs: BunJobs, id: string) {
  await waitFor(
    async () => (await jobs.queue("media").getJob(id))?.state === "completed",
    { timeout: 5_000 },
  );
  return (await jobs.queue("media").getJob(id))!;
}

describe("a remote worker listening over WebSockets", () => {
  it("runs a job through an executor that dialled in to a plain listen address", async () => {
    const jobs = context();
    const url = await address();
    const listener = worker(jobs, { listen: url });
    const job = await jobs.queue("media").add("resize", { n: 1 });
    void listener.run();
    await listeningAt(url);
    const ws = await connect(url);
    const executor = await dialIn(ws, { auto: true });
    expect(executor.welcome?.role).toBe("gateway");
    expect((await completed(jobs, job.id)).returnValue).toBe("done");
    expect(listener.target.remote?.binding).toBe("ws-reverse");
    expect(listener.target.remote?.sessions?.open).toBe(1);
    await listener.close();
    // Closing the worker ends the executor's socket, as draining.
    expect((await ws.closed).code).toBe(WS_CLOSE.draining);
  });

  it("listens at wsListen's own address", async () => {
    const jobs = context();
    const url = await address("/");
    const listener = worker(jobs, { provider: wsListen({ listen: url }) });
    const job = await jobs.queue("media").add("resize", { n: 1 });
    void listener.run();
    await listeningAt(url);
    await dialIn(await connect(url), { auto: true });
    expect((await completed(jobs, job.id)).returnValue).toBe("done");
    await listener.close();
  });

  it("closes an executor it does not accept with 4403 EXECUTOR_UNKNOWN", async () => {
    const jobs = context();
    const url = await address();
    const listener = worker(jobs, {
      listen: { url, executors: ["media-executor"] },
    });
    void listener.run();
    await listeningAt(url);
    const ws = await connect(url);
    await dialIn(ws, { name: "intruder" });
    const closed = await ws.closed;
    expect(closed.code).toBe(4403);
    expect(closed.reason).toBe("EXECUTOR_UNKNOWN");
    // The control: the named executor is let in.
    const named = await connect(url);
    const executor = await dialIn(named, { name: "media-executor" });
    expect(executor.welcome?.role).toBe("gateway");
    await listener.close();
  });

  it("closes a socket that sends a binary message with 4400", async () => {
    const jobs = context();
    const url = await address();
    const listener = worker(jobs, { listen: url });
    void listener.run();
    await listeningAt(url);
    const ws = await connect(url);
    ws.socket.send(new Uint8Array([1, 2, 3]));
    expect((await ws.closed).code).toBe(WS_CLOSE.protocol);
    await listener.close();
  });

  it("answers what is not a WebSocket upgrade with the subprotocol, and other paths, before any socket opens", async () => {
    const jobs = context();
    const url = await address();
    const listener = worker(jobs, { listen: url });
    void listener.run();
    await listeningAt(url);
    const http = url.replace(/^ws/, "http");
    const plain = await fetch(http);
    expect(plain.status).toBe(426);
    expect(plain.headers.get("upgrade")).toBe("websocket");
    expect((await fetch(`${http}/elsewhere`)).status).toBe(404);
    // An upgrade that does not offer the subprotocol is refused before it
    // becomes a socket.
    const refused = await fetch(http, {
      headers: {
        upgrade: "websocket",
        connection: "Upgrade",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
        "sec-websocket-version": "13",
        "sec-websocket-protocol": "not-bun-jobs",
      },
      signal: AbortSignal.timeout(2_000),
    });
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain(WS_SUBPROTOCOL);
    await expect(connect(url, ["not-bun-jobs"])).rejects.toThrow("no socket");
    await listener.close();
  });

  it("refuses an address it cannot listen on safely", () => {
    expect(() => wsListen({ listen: "wss://0.0.0.0:8443/jobs" })).toThrow(
      /listen on wss: needs tls \{ cert, key \}/,
    );
    expect(() => wsListen({ listen: "ws://0.0.0.0:8080/jobs" })).toThrow(
      /listen must be wss: unless it is a loopback address/,
    );
    expect(() => wsListen({ listen: "tcp://127.0.0.1:7000" })).toThrow(
      /listen must be wss:/,
    );
    expect(() =>
      wsListen({ listen: "ws://127.0.0.1:8080", port: 1 } as never),
    ).toThrow(/wsListen does not take port/);
    // The control: loopback ws: and a Unix socket are taken.
    expect(wsListen({ listen: "ws://127.0.0.1:8080/jobs" })).toBeDefined();
    expect(wsListen({ listen: "ws+unix:///tmp/bun-jobs.sock" })).toBeDefined();
  });

  it("checks listen.tls's ca and requestCert, and takes them when they are right", () => {
    const pem = { cert: "cert", key: "key" };
    expect(() =>
      wsListen({
        listen: { url: "wss://0.0.0.0:8443/jobs", tls: { ...pem, ca: 5 } },
      } as never),
    ).toThrow(/listen\.tls\.ca must be PEM text or a list of it/);
    expect(() =>
      wsListen({
        listen: {
          url: "wss://0.0.0.0:8443/jobs",
          tls: { ...pem, requestCert: "yes" },
        },
      } as never),
    ).toThrow(/listen\.tls\.requestCert must be true or false/);
    expect(() =>
      wsListen({ listen: { url: "wss://0.0.0.0:8443/jobs", tls: 5 } } as never),
    ).toThrow(/listen\.tls needs cert and key/);
    // The control: a ca list and requestCert are taken.
    expect(
      wsListen({
        listen: {
          url: "wss://0.0.0.0:8443/jobs",
          tls: { ...pem, ca: ["ca"], requestCert: true },
        },
      }),
    ).toBeDefined();
  });

  it("takes listen or wsListen's own address, not both", () => {
    const jobs = context();
    expect(() =>
      worker(jobs, {
        provider: wsListen({ listen: "ws://127.0.0.1:8080/jobs" }),
        listen: "ws://127.0.0.1:8080/jobs",
      }),
    ).toThrow(/takes listen or a provider that names its own address/);
  });
});
