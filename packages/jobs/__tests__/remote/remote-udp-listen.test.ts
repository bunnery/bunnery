/**
 * The experimental `udp-reverse` binding end to end: a remote worker that
 * listens over UDP (a target `listen: "udp://…"`, or `udpListen`), and a
 * real `createRemoteExecutor()` that dials it with `dialUdp()`, through a
 * UDP proxy that drops, repeats and reorders datagrams (seeded, the seed
 * printed), moves the executor's side to a new port (a NAT rebinding) or
 * cuts the path. What crosses the wire is read back from the proxy: one
 * padded hello from the executor, every frame after it sealed, a signed
 * refusal for an unlisted name, and a stateless reset when the worker no
 * longer holds the session.
 */

import type { RemoteDialer } from "../../lib/remote/serve";
import type { LossProfile } from "../helpers/lossyDatagrams";
import { createTestLogger, getPort, noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { Buffer } from "node:buffer";
import { BunJobs, MemoryDriver } from "../../lib/index";
import { udpListen } from "../../lib/providers/udp";
import { createRemoteExecutor } from "../../lib/remote";
import { nodeHmacSha256 } from "../../lib/remote/host/mac";
import { utf8 } from "../../lib/remote/mac";
import {
  encodeResetDatagram,
  RESET_DATAGRAM_BYTES,
  readResetDatagram,
  resetToken,
} from "../../lib/remote/protocol/datagram";
import { dialUdp } from "../../lib/remote/serve";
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

/** A marker in the job's data and result: never on the wire. */
const MARKER = "marker-udp-reverse-plaintext-must-not-cross";

function context(logger = noopLogger): BunJobs {
  const jobs = new BunJobs({
    namespace: testNamespace("rudpl"),
    driver: new MemoryDriver(),
    logger,
  });
  cleanup.push(() => jobs.close({ timeout: 100 }));
  return jobs;
}

/** A free loopback port for the worker to listen on. */
async function freePort(): Promise<number> {
  return await getPort();
}

/** A worker that listens on `target`, its probes off. */
function listening(jobs: BunJobs, target: Record<string, unknown>) {
  const worker = jobs.remoteWorker(
    "media",
    {
      secret: SECRET,
      health: { canary: false, readinessIntervalMs: 0 },
      heartbeat: { resumeWindowMs: 10_000 },
      ...target,
    } as never,
    { pollInterval: 5, maxBlock: 10, lockDuration: 10_000 },
  );
  void worker.run();
  cleanup.push(() => worker.close({ force: true }));
  return worker;
}

/** An executor that reports progress and echoes its data back, and its logs. */
function executor(handlers: Record<string, string> = {}) {
  const logs: { level: string; message: string }[] = [];
  const extra = Object.fromEntries(
    Object.keys(handlers).map((name) => [name, async () => name]),
  );
  return {
    logs,
    executor: createRemoteExecutor({
      secret: SECRET,
      handlers: {
        echo: async (job) => {
          await job.updateProgress(50);
          return job.data;
        },
        ...extra,
      },
      onLog: (level, message) => logs.push({ level, message }),
    }),
  };
}

async function dialing(
  remote: ReturnType<typeof createRemoteExecutor>,
  options: Parameters<typeof dialUdp>[1],
): Promise<RemoteDialer> {
  const dialer = await dialUdp(remote, options);
  cleanup.push(() => dialer.stop(true));
  return dialer;
}

/** A lossy proxy in front of the worker at `port`, closed after the test. */
async function proxy(port: number, profile: LossProfile = {}, seed = 1) {
  const front = await lossyUdpProxy(
    { hostname: "127.0.0.1", port },
    profile,
    seed,
  );
  cleanup.push(() => front.close());
  return front;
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
        `job ${job.id} never completed: it is ${(await jobs.queue("media").getJob(job.id))?.state}`,
    },
  );
  return (await jobs.queue("media").getJob(job.id))!;
}

describe("the udp-reverse binding", () => {
  it("runs a job over a plain listen on udp: : one padded hello from the executor, then every frame sealed", async () => {
    const port = await freePort();
    const jobs = context();
    const worker = listening(jobs, { listen: `udp://127.0.0.1:${port}` });
    const path = await proxy(port);
    const up: Uint8Array[] = [];
    const down: Uint8Array[] = [];
    const tapUp = path.up.send.bind(path.up);
    path.up.send = (datagram) => {
      up.push(datagram.slice());
      tapUp(datagram);
    };
    const tapDown = path.down.send.bind(path.down);
    path.down.send = (datagram) => {
      down.push(datagram.slice());
      tapDown(datagram);
    };
    const { executor: remote, logs } = executor();
    const dialer = await dialing(remote, {
      url: `udp://127.0.0.1:${path.port}`,
    });
    await waitFor(() => dialer.connected, { timeout: 5_000 });
    const record = await runs(jobs, { marker: MARKER, n: 1 });
    expect(record.returnValue).toEqual({ marker: MARKER, n: 1 });
    expect(record.progress).toBe(50);
    expect(worker.target.remote).toMatchObject({ binding: "udp-reverse" });
    // The executor's hello, padded to 1,200 bytes, HANDSHAKE.
    expect(up[0]!.length).toBe(1200);
    expect(up[0]![3]! & 0x04).toBe(0x04);
    // The worker's welcome: HANDSHAKE, no larger than the hello.
    expect(down[0]![3]! & 0x04).toBe(0x04);
    expect(down[0]!.length).toBeLessThanOrEqual(1200);
    for (const datagram of [...up.slice(1), ...down.slice(1)]) {
      expect(datagram.length).toBeLessThanOrEqual(1200);
      expect(datagram[3]! & 0x04, "no handshake after the first").toBe(0);
      expect(datagram[3]! & 0x02, "every frame after it sealed").toBe(0x02);
      expect(Buffer.from(datagram).includes(MARKER)).toBe(false);
    }
    expect(
      logs.filter((line) => line.message.includes("experimental")),
    ).toHaveLength(1);
  });

  it("runs every job through loss, repeats and reordering, and one larger than a datagram, over udpListen", async () => {
    const seed = lossSeed("udp-reverse end to end");
    const port = await freePort();
    const jobs = context();
    listening(jobs, {
      provider: udpListen({ url: `udp://127.0.0.1:${port}` }),
    });
    const path = await proxy(
      port,
      { loss: 0.1, duplicate: 0.05, reorder: 0.1 },
      seed,
    );
    const { executor: remote } = executor();
    // One session: the proxy answers one source address.
    const dialer = await dialing(remote, {
      url: `udp://127.0.0.1:${path.port}`,
    });
    await waitFor(() => dialer.connected, { timeout: 15_000 });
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

  it("warns of no limit with both ends' defaults", async () => {
    const port = await freePort();
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    listening(jobs, { listen: `udp://127.0.0.1:${port}` });
    const { executor: remote } = executor();
    const dialer = await dialing(remote, { url: `udp://127.0.0.1:${port}` });
    await waitFor(() => dialer.connected, { timeout: 5_000 });
    await runs(jobs, { defaults: true });
    expect(
      events
        .filter((event) => event.message.includes("advertises limits"))
        .map((event) => event.message),
    ).toEqual([]);
  });

  it("tells each dialer once that the binding is experimental, however many sessions it opens", async () => {
    const port = await freePort();
    const jobs = context();
    listening(jobs, { listen: `udp://127.0.0.1:${port}` });
    const experimental = (logs: { message: string }[]) =>
      logs.filter((line) => line.message.includes("experimental"));
    const first = executor();
    const second = executor();
    const one = await dialing(first.executor, {
      url: `udp://127.0.0.1:${port}`,
      sessions: 2,
    });
    const two = await dialing(second.executor, {
      url: `udp://127.0.0.1:${port}`,
    });
    await waitFor(() => one.sessions === 2 && two.connected, {
      timeout: 10_000,
    });
    // A second dialer in the same process is told too: it is its own line.
    expect(experimental(first.logs)).toHaveLength(1);
    expect(experimental(second.logs)).toHaveLength(1);
    expect(experimental(second.logs)[0]).toMatchObject({ level: "info" });
  });

  it("carries jobs on several sessions of one executor, each its own connection id", async () => {
    const port = await freePort();
    const jobs = context();
    listening(jobs, { listen: `udp://127.0.0.1:${port}` });
    const { executor: remote } = executor();
    const dialer = await dialing(remote, {
      url: `udp://127.0.0.1:${port}`,
      sessions: 3,
    });
    await waitFor(() => dialer.sessions === 3, { timeout: 10_000 });
    const records = await Promise.all(
      Array.from({ length: 12 }, (_, n) => runs(jobs, { n })),
    );
    expect(records.map((record) => record.returnValue)).toEqual(
      Array.from({ length: 12 }, (_, n) => ({ n })),
    );
  });

  it("keeps the session when the executor's address moves (a NAT rebinding)", async () => {
    const port = await freePort();
    const jobs = context();
    listening(jobs, { listen: `udp://127.0.0.1:${port}` });
    // The proxy's upstream socket is the executor's address as the worker
    // sees it: rebinding it moves the executor.
    const path = await proxy(port);
    const { executor: remote } = executor();
    await dialing(remote, { url: `udp://127.0.0.1:${path.port}` });
    await runs(jobs, { before: true });
    await path.rebind();
    const record = await runs(jobs, { after: true });
    expect(record.returnValue).toEqual({ after: true });
    expect(path.helloCount()).toBe(1);
  });

  it("dials again at once on the worker's stateless reset, and ignores a reset with another token", async () => {
    const port = await freePort();
    const jobs = context();
    listening(jobs, { listen: `udp://127.0.0.1:${port}` });
    const path = await proxy(port);
    const { executor: remote } = executor();
    await dialing(remote, { url: `udp://127.0.0.1:${path.port}` });
    await runs(jobs, { first: true });
    expect(path.helloCount()).toBe(1);
    const connId = path.lastConnId()!;
    // A forged reset: the right id, a token under another key.
    path.inject(
      encodeResetDatagram(
        connId,
        await resetToken(
          nodeHmacSha256,
          utf8("another-secret-0123456789abcdef"),
          connId,
        ),
      ),
    );
    await Bun.sleep(100);
    await runs(jobs, { second: true });
    expect(path.helloCount()).toBe(1);
    // A second listening worker, the same secret, in the first one's
    // place: it does not hold the session, so it answers with a RESET,
    // and the executor dials again on a new connection id.
    const standPort = await freePort();
    const other = context();
    listening(other, { listen: `udp://127.0.0.1:${standPort}` });
    path.retarget(standPort);
    await waitFor(() => path.resetCount() > 0, { timeout: 10_000 });
    await waitFor(() => path.helloCount() === 2, { timeout: 10_000 });
    const record = await runs(other, { third: true }, 15_000);
    expect(record.returnValue).toEqual({ third: true });
  }, 30_000);

  it("resumes the session on a new connection id, the job running across it", async () => {
    const port = await freePort();
    const jobs = context();
    const worker = listening(jobs, { listen: `udp://127.0.0.1:${port}` });
    const path = await proxy(port);
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    let started = 0;
    const remote = createRemoteExecutor({
      secret: SECRET,
      handlers: {
        slow: async (job) => {
          started += 1;
          await gate;
          return job.data;
        },
      },
    });
    const dialer = await dialing(remote, {
      url: `udp://127.0.0.1:${path.port}`,
    });
    await waitFor(() => dialer.connected, { timeout: 5_000 });
    const job = await jobs.queue("media").add("slow", { across: true });
    await waitFor(() => started === 1, { timeout: 5_000 });
    // The executor's channel ends: a RESET under the worker's own key for
    // the connection id in use, as an instance that lost it would send.
    const connId = path.lastConnId()!;
    path.inject(
      encodeResetDatagram(
        connId,
        await resetToken(nodeHmacSha256, utf8(SECRET), connId),
      ),
    );
    await waitFor(() => path.helloCount() === 2, { timeout: 5_000 });
    await waitFor(() => dialer.connected, { timeout: 5_000 });
    open();
    await waitFor(
      async () =>
        (await jobs.queue("media").getJob(job.id))?.state === "completed",
      { timeout: 10_000 },
    );
    expect((await jobs.queue("media").getJob(job.id))!.returnValue).toEqual({
      across: true,
    });
    // The one attempt carried on: resumed, not run again.
    expect(started).toBe(1);
    expect(worker.target.remote).toMatchObject({ binding: "udp-reverse" });
  }, 20_000);

  it("answers an unknown connection id with one reset no larger than the cause", async () => {
    const port = await freePort();
    const jobs = context();
    // The listener starts with the claim loop's first watch: the probe
    // below sends until it answers.
    listening(jobs, { listen: `udp://127.0.0.1:${port}` });
    const answers: Uint8Array[] = [];
    const probe = await Bun.udpSocket({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data: (_s, data) => {
          answers.push(new Uint8Array(data));
        },
        // Port-unreachable until the worker listens.
        error: () => {},
      },
    });
    cleanup.push(() => probe.close());
    const stray = new Uint8Array(200);
    stray.set([0x42, 0x4a, 1, 0x03, 1, 2, 3, 4, 5, 6, 7, 8]);
    await waitFor(
      () => {
        probe.send(stray, port, "127.0.0.1");
        return answers.length > 0;
      },
      { timeout: 5_000, interval: 100 },
    );
    const reset = readResetDatagram(answers[0]!);
    expect(answers[0]!.length).toBe(RESET_DATAGRAM_BYTES);
    expect(reset?.connId).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
    expect(reset?.token).toEqual(
      await resetToken(nodeHmacSha256, utf8(SECRET), reset!.connId),
    );
    // A short one is answered with nothing (after the answers to the
    // probes sent while the worker started have arrived).
    await Bun.sleep(300);
    const before = answers.length;
    probe.send(stray.subarray(0, RESET_DATAGRAM_BYTES - 1), port, "127.0.0.1");
    await Bun.sleep(300);
    expect(answers.length).toBe(before);
  });

  it("refuses an executor its executors list does not name, with a signed EXECUTOR_UNKNOWN the executor logs", async () => {
    const port = await freePort();
    const jobs = context();
    const worker = listening(jobs, {
      provider: udpListen({
        url: `udp://127.0.0.1:${port}`,
        executors: ["media-executor"],
      }),
    });
    const { executor: stranger, logs } = executor();
    const dialer = await dialing(stranger, {
      url: `udp://127.0.0.1:${port}`,
      name: "someone-else",
    });
    await waitFor(
      () =>
        logs.some(
          (line) =>
            line.level === "warn" && line.message.includes("EXECUTOR_UNKNOWN"),
        ),
      { timeout: 10_000 },
    );
    expect(dialer.connected).toBe(false);
    expect(worker.target.remote).toBeUndefined();
    // The control: the listed name is let in.
    const { executor: listed } = executor();
    const admitted = await dialing(listed, {
      url: `udp://127.0.0.1:${port}`,
      name: "media-executor",
    });
    await waitFor(() => admitted.connected, { timeout: 5_000 });
    expect((await runs(jobs, "listed")).returnValue).toBe("listed");
  }, 20_000);

  it("refuses at dial an executor whose hello does not fit one datagram", async () => {
    const port = await freePort();
    const jobs = context();
    listening(jobs, { listen: `udp://127.0.0.1:${port}` });
    // Sixty long handler names: the hello's document outgrows 1,120 bytes.
    const names = Object.fromEntries(
      Array.from({ length: 60 }, (_, n) => [
        `a-rather-long-handler-name-${n}`,
        "",
      ]),
    );
    const { executor: crowded, logs } = executor(names);
    const dialer = await dialing(crowded, { url: `udp://127.0.0.1:${port}` });
    await waitFor(
      () =>
        logs.some((line) =>
          line.message.includes("a datagram's hello carries at most 1120"),
        ),
      { timeout: 5_000 },
    );
    expect(dialer.connected).toBe(false);
  });

  it("refuses a keepalive over 25 s, tls on udp:, and udpListen beside listen", () => {
    const jobs = context();
    const target = (extra: Record<string, unknown>) => () =>
      jobs.remoteWorker("media", { secret: SECRET, ...extra } as never);
    expect(
      target({
        listen: "udp://127.0.0.1:7443",
        heartbeat: { keepaliveMs: 30_000 },
      }),
    ).toThrow("udp needs keepaliveMs ≤ 25000");
    expect(
      target({
        provider: udpListen({ url: "udp://127.0.0.1:7443" }),
        heartbeat: { keepaliveMs: 30_000 },
      }),
    ).toThrow("udp needs keepaliveMs ≤ 25000");
    expect(
      target({
        listen: {
          url: "udp://127.0.0.1:7443",
          tls: { cert: "c", key: "k" },
        },
      }),
    ).toThrow(
      "listen takes no tls on udp:: a udp session is sealed with the secret",
    );
    expect(target({ listen: "udp://127.0.0.1:7443/jobs" })).toThrow(
      "a udp: URL has no path",
    );
    expect(
      target({
        listen: "udp://127.0.0.1:7443",
        provider: udpListen({ url: "udp://127.0.0.1:7443" }),
      }),
    ).toThrow("takes listen or a provider that names its own address");
    expect(target({ listen: "quic://127.0.0.1:7443" })).toThrow(
      "with no provider, listen is wss:, ws: on a loopback address, ws+unix:, tcp+tls:, tcp:, unix: or udp:",
    );
  });

  it("refuses udpListen and dialUdp options out of range", async () => {
    const cases: [unknown, string][] = [
      [{}, "url is required"],
      [{ url: "tcp://127.0.0.1:7443" }, "the scheme must be udp:"],
      [{ url: "udp://0.0.0.0:7443", executors: [] }, "executors must be"],
      [
        { url: "udp://0.0.0.0:7443", maxDatagramBytes: 2000 },
        "maxDatagramBytes must be a whole number from 1200 to 1452",
      ],
      [
        { url: "udp://0.0.0.0:7443", sessions: 2 },
        "udpListen does not take sessions",
      ],
    ];
    for (const [config, message] of cases) {
      expect(() => udpListen(config as never), JSON.stringify(config)).toThrow(
        message,
      );
    }
    const { executor: remote } = executor();
    const dials: [unknown, string][] = [
      [{}, "url must be the worker's address"],
      [{ url: "tcp://w:7443" }, "url: the scheme must be udp:"],
      [
        { url: "udp://127.0.0.1:7443", sessions: 65 },
        "sessions must be a whole number from 1 to 64",
      ],
      [
        { url: "udp://127.0.0.1:7443", window: 0 },
        "window must be a whole number from 1 to 256",
      ],
      [
        { url: "udp://127.0.0.1:7443", recvBufferBytes: 10 },
        "recvBufferBytes must be a whole number of bytes from 65536",
      ],
      [
        { url: "udp://127.0.0.1:7443", abandonAfterMs: 10 },
        "abandonAfterMs must be a whole number from 1000 to 3600000",
      ],
      [
        { url: "udp://127.0.0.1:7443", tls: {} },
        "dialUdp() does not take tls: it takes url, name, sessions",
      ],
    ];
    for (const [options, message] of dials) {
      const thrown = await dialUdp(remote, options as never).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(thrown, JSON.stringify(options)).toBeInstanceOf(ConfigError);
      expect(String(thrown), JSON.stringify(options)).toContain(message);
    }
  });

  it("dials with a sized receive buffer, on node:dgram, with a health port", async () => {
    const port = await freePort();
    const jobs = context();
    listening(jobs, { listen: `udp://127.0.0.1:${port}` });
    const { executor: remote } = executor();
    const healthPort = await getPort();
    const dialer = await dialing(remote, {
      url: `udp://127.0.0.1:${port}`,
      recvBufferBytes: 1 << 20,
      healthPort,
    });
    await waitFor(() => dialer.connected, { timeout: 5_000 });
    expect((await runs(jobs, "dgram")).returnValue).toBe("dgram");
    const ready = await fetch(`http://127.0.0.1:${healthPort}/readyz`);
    expect(ready.status).toBe(200);
  });
});
