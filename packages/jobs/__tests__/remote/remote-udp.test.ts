/**
 * The experimental `udp` binding end to end: a remote worker whose `url`
 * (or `udpExecute` provider) is `udp://`, against a real
 * `createRemoteExecutor()` served by `serveUdp()`, through a UDP proxy that
 * drops, repeats and reorders datagrams (seeded, the seed printed), moves
 * the worker's side to a new port (a NAT rebinding) or cuts the path. What
 * crosses the wire is read back from the proxy: one padded hello, every
 * frame after it sealed, a stateless reset when the executor no longer
 * holds the session.
 */

import type { RemoteUdpServer } from "../../lib/remote/serve";
import type { LossProfile } from "../helpers/lossyDatagrams";
import { noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { Buffer } from "node:buffer";
import { BunJobs, MemoryDriver } from "../../lib/index";
import { udpExecute } from "../../lib/providers/udp";
import { sendDatagram } from "../../lib/providers/udp/socket";
import { createRemoteExecutor } from "../../lib/remote";
import { nodeHmacSha256 } from "../../lib/remote/host/mac";
import { utf8 } from "../../lib/remote/mac";
import {
  encodeResetDatagram,
  readResetDatagram,
  RESET_DATAGRAM_BYTES,
  resetToken,
} from "../../lib/remote/protocol/datagram";
import { createFrameNonce } from "../../lib/remote/protocol/frame";
import { SessionChannel } from "../../lib/remote/protocol/session";
import { serveUdp } from "../../lib/remote/serve";
import { ConfigError } from "../../lib/shared/errors";
import { testNamespace, waitFor } from "../helpers";
import { lossSeed, lossyUdpProxy } from "../helpers/lossyDatagrams";
import { SECRET } from "../helpers/remoteExecutor";

const cleanup: (() => unknown)[] = [];

afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) {
    await step();
  }
});

/** A context on a memory driver, closed after the test. */
function context(logger = noopLogger): BunJobs {
  const jobs = new BunJobs({
    namespace: testNamespace("rudp"),
    driver: new MemoryDriver(),
    logger,
  });
  cleanup.push(() => jobs.close({ timeout: 100 }));
  return jobs;
}

/** An executor that reports progress and echoes its data back. */
function executor(lines?: string[]) {
  return createRemoteExecutor({
    secret: SECRET,
    ...(lines === undefined
      ? {}
      : { onLog: (_level, message) => lines.push(message) }),
    handlers: {
      echo: async (job) => {
        await job.updateProgress(50);
        return job.data;
      },
    },
  });
}

/** Serves an executor with `serveUdp` on loopback, stopped after the test. */
async function serve(
  options: Partial<Parameters<typeof serveUdp>[1]> = {},
  lines?: string[],
): Promise<RemoteUdpServer> {
  const server = await serveUdp(executor(lines), {
    port: 0,
    hostname: "127.0.0.1",
    healthPort: 0,
    ...options,
  });
  cleanup.push(() => server.stop(true));
  return server;
}

/** A lossy proxy in front of `server`, closed after the test. */
async function proxy(server: RemoteUdpServer, profile: LossProfile, seed = 1) {
  const front = await lossyUdpProxy(
    { hostname: "127.0.0.1", port: server.port },
    profile,
    seed,
  );
  cleanup.push(() => front.close());
  return front;
}

/** A worker on `target`, its probes off. */
function worker(jobs: BunJobs, target: Record<string, unknown>) {
  const w = jobs.remoteWorker(
    "media",
    {
      secret: SECRET,
      health: { canary: false, readinessIntervalMs: 0 },
      ...target,
    } as never,
    { pollInterval: 5, maxBlock: 10, publish: true },
  );
  void w.run();
  cleanup.push(() => w.close({ force: true }));
  return w;
}

/** Adds an `echo` job and waits for it to complete; its record. */
async function runs(jobs: BunJobs, data: unknown, timeout = 10_000) {
  const job = await jobs.queue("media").add("echo", data);
  await waitFor(
    async () =>
      (await jobs.queue("media").getJob(job.id))?.state === "completed",
    {
      timeout,
      message: async () =>
        `job never completed: ${JSON.stringify(await jobs.queue("media").getJob(job.id))}`,
    },
  );
  return (await jobs.queue("media").getJob(job.id))!;
}

const MARKER = "marker-udp-plaintext-must-not-cross";

describe("the udp binding", () => {
  it("runs a job over udp:// : one padded hello, then every frame sealed, loopback included", async () => {
    const lines: string[] = [];
    const server = await serve({}, lines);
    const path = await proxy(server, {});
    const seen: Uint8Array[] = [];
    const tap = path.up.send.bind(path.up);
    path.up.send = (datagram) => {
      seen.push(datagram.slice());
      tap(datagram);
    };
    const jobs = context();
    worker(jobs, { url: `udp://127.0.0.1:${path.port}` });
    const record = await runs(jobs, { marker: MARKER, n: 1 });
    expect(record.returnValue).toEqual({ marker: MARKER, n: 1 });
    expect(record.progress).toBe(50);
    // The first datagram is the hello, padded to 1,200 bytes, HANDSHAKE.
    expect(seen[0]!.length).toBe(1200);
    expect(seen[0]![3]! & 0x04).toBe(0x04);
    for (const datagram of seen.slice(1)) {
      expect(datagram.length).toBeLessThanOrEqual(1200);
      expect(datagram[3]! & 0x04, "no handshake after the hello").toBe(0);
      expect(datagram[3]! & 0x02, "every frame after it sealed").toBe(0x02);
      expect(Buffer.from(datagram).includes(MARKER)).toBe(false);
    }
    expect(lines.filter((line) => line.includes("experimental"))).toHaveLength(
      1,
    );
  });

  it("runs every job through loss, repeats and reordering, and a job larger than one datagram", async () => {
    const seed = lossSeed("udp end to end");
    const server = await serve();
    const path = await proxy(
      server,
      { loss: 0.1, duplicate: 0.05, reorder: 0.1 },
      seed,
    );
    const jobs = context();
    worker(jobs, {
      provider: udpExecute({ url: `udp://127.0.0.1:${path.port}` }),
    });
    const big = "b".repeat(20_000);
    const records = await Promise.all([
      runs(jobs, { big }, 30_000),
      ...Array.from({ length: 10 }, (_, n) => runs(jobs, { n }, 30_000)),
    ]);
    expect(records[0]!.returnValue).toEqual({ big });
    expect(records.slice(1).map((record) => record.returnValue)).toEqual(
      Array.from({ length: 10 }, (_, n) => ({ n })),
    );
    expect(path.up.counts.dropped + path.down.counts.dropped).toBeGreaterThan(
      0,
    );
  }, 40_000);

  it("keeps the session when the worker's address moves (a NAT rebinding)", async () => {
    const server = await serve();
    const path = await proxy(server, {});
    const jobs = context();
    worker(jobs, { url: `udp://127.0.0.1:${path.port}` });
    await runs(jobs, { before: true });
    const before = path.up.counts.sent;
    await path.rebind();
    const record = await runs(jobs, { after: true });
    expect(record.returnValue).toEqual({ after: true });
    expect(path.up.counts.sent).toBeGreaterThan(before);
    // No second hello: the same connection id carried on.
    expect(path.helloCount()).toBe(1);
  });

  it("opens a new session at once on a stateless reset from an executor that lost it", async () => {
    const server = await serve();
    const path = await proxy(server, {});
    const jobs = context();
    worker(jobs, { url: `udp://127.0.0.1:${path.port}` });
    await runs(jobs, { first: true });
    expect(path.helloCount()).toBe(1);
    // A second server, the same secret, on the same port's place: it holds
    // no session, so it answers with a RESET.
    const stand = await serve();
    path.retarget(stand.port);
    const record = await runs(jobs, { second: true }, 15_000);
    expect(record.returnValue).toEqual({ second: true });
    expect(path.resetCount()).toBeGreaterThan(0);
    expect(path.helloCount()).toBe(2);
  }, 20_000);

  it("ignores a reset whose token is not the welcome's", async () => {
    const server = await serve();
    const path = await proxy(server, {});
    const jobs = context();
    worker(jobs, { url: `udp://127.0.0.1:${path.port}` });
    await runs(jobs, { first: true });
    const connId = path.lastConnId()!;
    // A forged reset: the right id, a token under another key.
    const wrong = await resetToken(
      nodeHmacSha256,
      utf8("another-secret-0123456789abcdef"),
      connId,
    );
    path.inject(encodeResetDatagram(connId, wrong));
    await Bun.sleep(100);
    await runs(jobs, { second: true });
    expect(path.helloCount()).toBe(1);
    // The control: the right token resets it.
    path.inject(
      encodeResetDatagram(
        connId,
        await resetToken(nodeHmacSha256, utf8(SECRET), connId),
      ),
    );
    await waitFor(() => path.helloCount() === 2, { timeout: 5_000 });
  });

  it("answers an unknown connection id with one reset no larger than the cause, and a short one with nothing", async () => {
    const server = await serve();
    const answers: Uint8Array[] = [];
    const probe = await Bun.udpSocket({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data: (_s, data) => {
          answers.push(new Uint8Array(data));
        },
      },
    });
    cleanup.push(() => probe.close());
    const stray = new Uint8Array(200);
    stray.set([0x42, 0x4a, 1, 0x03, 1, 2, 3, 4, 5, 6, 7, 8]);
    probe.send(stray, server.port, "127.0.0.1");
    await waitFor(() => answers.length === 1, { timeout: 2_000 });
    expect(answers[0]!.length).toBe(RESET_DATAGRAM_BYTES);
    expect(readResetDatagram(answers[0]!)?.connId).toEqual(
      new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
    );
    probe.send(
      stray.subarray(0, RESET_DATAGRAM_BYTES - 1),
      server.port,
      "127.0.0.1",
    );
    // A genuine hello, MAC'd with the secret, not padded: whatever answered
    // it could be larger than what asked, so nothing does.
    const sent: Uint8Array[] = [];
    const unpadded = new SessionChannel({
      role: "g",
      keys: [utf8(SECRET)],
      mac: nodeHmacSha256,
      encoding: "binary",
      send: async (frame) => {
        sent.push(frame);
      },
    });
    cleanup.push(() => unpadded.dispose());
    await unpadded.handshake({
      op: "hello",
      v: 1,
      protocols: [1],
      role: "gateway",
      nonce: createFrameNonce(),
      t: Math.floor(Date.now() / 1000),
      at: Date.now(),
    });
    expect(sent[0]!.length).toBeLessThan(1200);
    probe.send(sent[0]!, server.port, "127.0.0.1");
    await Bun.sleep(300);
    expect(answers).toHaveLength(1);
  });

  it("keeps serving after answering a peer that is gone, and logs the loss at debug", async () => {
    const lines: string[] = [];
    const server = await serve({}, lines);
    // A stray datagram from a socket that then closes: the executor answers
    // it with a reset, to a port nothing listens on, and the ICMP
    // port-unreachable comes back to the executor's socket.
    for (let i = 0; i < 3; i++) {
      const gone = await Bun.udpSocket({ hostname: "127.0.0.1", port: 0 });
      const stray = new Uint8Array(200);
      stray.set([0x42, 0x4a, 1, 0x03, 9, 9, 9, 9, 9, 9, 9, i]);
      gone.send(stray, server.port, "127.0.0.1");
      gone.close();
    }
    await waitFor(() => lines.some((line) => line.includes("was lost")), {
      timeout: 2_000,
      message: () => `no loss logged: ${JSON.stringify(lines)}`,
    });
    const jobs = context();
    worker(jobs, { url: `udp://127.0.0.1:${server.port}` });
    const record = await runs(jobs, { after: "a gone peer" });
    expect(record.returnValue).toEqual({ after: "a gone peer" });
  });

  it("serves /healthz and /readyz on the health port", async () => {
    const server = await serve();
    const health = await fetch(`http://127.0.0.1:${server.healthPort}/healthz`);
    expect(health.status).toBe(200);
    const ready = await fetch(`http://127.0.0.1:${server.healthPort}/readyz`);
    expect(ready.status).toBe(200);
    expect(
      (await fetch(`http://127.0.0.1:${server.healthPort}/other`)).status,
    ).toBe(404);
  });

  it("serves the same with a sized receive buffer, on node:dgram", async () => {
    const server = await serve({ recvBufferBytes: 1 << 20 });
    const jobs = context();
    worker(jobs, { url: `udp://127.0.0.1:${server.port}` });
    const record = await runs(jobs, { dgram: true });
    expect(record.returnValue).toEqual({ dgram: true });
  });
});

describe("sendDatagram", () => {
  /** A peer that closed, a live one counting what it receives, and the sender. */
  async function peers() {
    let received = 0;
    const live = await Bun.udpSocket({
      hostname: "127.0.0.1",
      socket: {
        data: () => {
          received++;
        },
      },
    });
    const sender = await Bun.udpSocket({
      hostname: "127.0.0.1",
      socket: { data() {}, error() {} },
    });
    const gone = await Bun.udpSocket({ hostname: "127.0.0.1" });
    const gonePort = gone.port;
    gone.close();
    cleanup.push(
      () => live.close(),
      () => sender.close(),
    );
    // The send to the closed port, then the ICMP answer arriving while the
    // loop is busy, so it is still pending on the sender's socket.
    sender.send("to the gone peer", gonePort, "127.0.0.1");
    Bun.sleepSync(30);
    return { live, sender, received: () => received };
  }

  it("delivers to a live peer though a gone peer's error is pending", async () => {
    const { live, sender, received } = await peers();
    const lost: Error[] = [];
    sendDatagram(
      sender,
      utf8("to the live peer"),
      live.port,
      "127.0.0.1",
      (error) => lost.push(error),
    );
    await waitFor(() => received() === 1, { timeout: 1_000 });
    expect(lost).toHaveLength(0);
  });

  it("control: a plain send there throws the gone peer's error and loses the datagram", async () => {
    const { live, sender, received } = await peers();
    expect(() =>
      sender.send("to the live peer", live.port, "127.0.0.1"),
    ).toThrow(/ECONNREFUSED/);
    await Bun.sleep(100);
    expect(received()).toBe(0);
  });

  it("tells lost of a datagram that fails twice, and never throws", () => {
    const lost: Error[] = [];
    let calls = 0;
    const failing = {
      send: (): boolean => {
        calls++;
        throw new Error("ECONNREFUSED: connection refused, send");
      },
    };
    sendDatagram(failing, new Uint8Array(1), 1, "127.0.0.1", (error) =>
      lost.push(error),
    );
    expect(calls).toBe(2);
    expect(lost.map((error) => error.message)).toEqual([
      "ECONNREFUSED: connection refused, send",
    ]);
  });
});

describe("the udp binding's refusals", () => {
  it("refuses a keepalive over 25 s on a udp target, by url or provider", () => {
    const jobs = context();
    for (const target of [
      { url: "udp://127.0.0.1:7443" },
      { provider: udpExecute({ url: "udp://127.0.0.1:7443" }) },
    ]) {
      expect(() =>
        jobs.remoteWorker("media", {
          secret: SECRET,
          heartbeat: { keepaliveMs: 30_000 },
          ...target,
        } as never),
      ).toThrow(
        new ConfigError(
          "udp needs keepaliveMs ≤ 25000: NATs forget a UDP flow after 30 s",
        ),
      );
    }
    // The control: 25 s is taken.
    expect(() =>
      jobs.remoteWorker("media", {
        secret: SECRET,
        heartbeat: { keepaliveMs: 25_000 },
        url: "udp://127.0.0.1:7443",
      } as never),
    ).not.toThrow();
  });

  it("refuses serveUdp without a health port, or with a datagram size out of range", async () => {
    await expect(serveUdp(executor(), { port: 0 } as never)).rejects.toThrow(
      "serveUdp(): healthPort is required",
    );
    await expect(
      serveUdp(executor(), { port: 0, healthPort: 0, maxDatagramBytes: 1500 }),
    ).rejects.toThrow(
      "serveUdp(): maxDatagramBytes must be a whole number from 1200 to 1452",
    );
  });

  it("refuses udpExecute options out of range, and a udp url with a path or tls", () => {
    expect(() => udpExecute({ url: "udp://h:1", window: 0 })).toThrow(
      "window must be a whole number from 1 to 256",
    );
    expect(() => udpExecute({ url: "udp://h:1/path" })).toThrow(
      "a udp: URL has no path",
    );
    const jobs = context();
    expect(() =>
      jobs.remoteWorker("media", {
        secret: SECRET,
        url: "udp://127.0.0.1:7443",
        tls: { ca: "x" },
      } as never),
    ).toThrow("a udp session is sealed with the secret instead");
  });
});
