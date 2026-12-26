/**
 * The `tcp` binding end to end: a remote worker whose `url` (or
 * `tcpExecute` provider) is `tcp://`, `tcp+tls://` or `unix://`, against a
 * real `createRemoteExecutor()` served by `serveTcp()`, through a relay that
 * hands the bytes on a few at a time. What crosses the wire is read back
 * from the relay: the preface, the length framing, and whether the frames
 * after the handshake are sealed.
 */

import type { RemoteTcpServer } from "../../lib/remote/serve";
import type { TcpChunker } from "../helpers/tcpChunker";
import { createTestLogger, noopLogger } from "@bunnery/common";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { Buffer } from "node:buffer";
import process from "node:process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { BunJobs, MemoryDriver } from "../../lib/index";
import { tcpExecute } from "../../lib/providers/tcp";
import { createRemoteExecutor } from "../../lib/remote";
import { FLAG_HANDSHAKE, FLAG_SEALED } from "../../lib/remote/protocol/binary";
import { nodeHmacSha256 } from "../../lib/remote/host/mac";
import { utf8 } from "../../lib/remote/mac";
import { createFrameNonce, HELLO_SID } from "../../lib/remote/protocol/frame";
import { SessionChannel } from "../../lib/remote/protocol/session";
import { serveTcp } from "../../lib/remote/serve";
import { FrameReader, FrameWriter } from "../../lib/providers/tcp/socket";
import { ConfigError } from "../../lib/shared/errors";
import { testNamespace, waitFor } from "../helpers";
import { SECRET } from "../helpers/remoteExecutor";
import { framesOf, joined, startTcpChunker } from "../helpers/tcpChunker";

const cleanup: (() => unknown)[] = [];

afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) {
    await step();
  }
});

/** A context on a memory driver, closed after the test. */
function context(logger = noopLogger): BunJobs {
  const jobs = new BunJobs({
    namespace: testNamespace("rtcp"),
    driver: new MemoryDriver(),
    logger,
  });
  // A worker whose executor cannot be used keeps its claims: close at once.
  cleanup.push(() => jobs.close({ timeout: 100 }));
  return jobs;
}

/** An executor that reports progress and echoes its data back. */
function executor(secret: string | string[] = SECRET) {
  return createRemoteExecutor({
    secret,
    handlers: {
      echo: async (job) => {
        await job.updateProgress(50);
        return job.data;
      },
    },
  });
}

/** Serves `executor` with `serveTcp`, stopped after the test. */
function serve(
  options: Parameters<typeof serveTcp>[1],
  secret?: string | string[],
): RemoteTcpServer {
  const server = serveTcp(executor(secret), { port: 0, ...options });
  cleanup.push(() => server.stop(true));
  return server;
}

/** A relay in front of `port`, stopped after the test. */
function relay(
  port: number,
  host = "127.0.0.1",
  extra: Partial<Parameters<typeof startTcpChunker>[0]> = {},
): TcpChunker {
  const chunker = startTcpChunker({ host, port, hostname: host, ...extra });
  cleanup.push(() => chunker.stop());
  return chunker;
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
async function runs(jobs: BunJobs, data: unknown, timeout = 8_000) {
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

/** Whether `needle` appears in `haystack`. */
function contains(haystack: Uint8Array, needle: string): boolean {
  return Buffer.from(haystack).includes(Buffer.from(needle));
}

/** This machine's first non-loopback IPv4 address, if it has one. */
function lanAddress(): string | undefined {
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal) {
        return entry.address;
      }
    }
  }
  return undefined;
}

const MARKER = "marker-7f3a-plaintext-must-not-cross";

describe("the tcp binding", () => {
  it("runs a job over tcp:// to a loopback address: preface, length framing, MAC'd frames in the clear", async () => {
    const server = serve({ hostname: "127.0.0.1" });
    const chunker = relay(server.port!);
    const jobs = context();
    const w = worker(jobs, { url: `tcp://127.0.0.1:${chunker.port}` });
    const record = await runs(jobs, { marker: MARKER });
    expect(record.returnValue).toEqual({ marker: MARKER });
    expect(w.target.remote).toMatchObject({ binding: "tcp" });

    const up = framesOf(joined(chunker.fromClient[0]!));
    const down = framesOf(joined(chunker.fromServer[0]!));
    expect(new TextDecoder().decode(up.preface)).toBe("BJRP/1\r\n");
    expect(new TextDecoder().decode(down.preface)).toBe("BJRP/1\r\n");
    expect(up.frames[0]![3]).toBe(FLAG_HANDSHAKE);
    expect(down.frames[0]![3]).toBe(FLAG_HANDSHAKE);
    // Loopback: nothing is sealed, so the job's data crosses in the clear.
    // This is the negative control for the sealed case below.
    expect(
      [...up.frames, ...down.frames].every(
        (frame) => (frame[3]! & FLAG_SEALED) === 0,
      ),
    ).toBe(true);
    expect(contains(joined(chunker.fromClient[0]!), MARKER)).toBe(true);
  });

  const lan = lanAddress();
  it.skipIf(lan === undefined)(
    "seals every frame after the handshake over tcp:// to a non-loopback address",
    async () => {
      const server = serve({ hostname: lan! });
      const chunker = relay(server.port!, lan!);
      const jobs = context();
      worker(jobs, { url: `tcp://${lan}:${chunker.port}` });
      const record = await runs(jobs, { marker: MARKER });
      expect(record.returnValue).toEqual({ marker: MARKER });
      const upBytes = joined(chunker.fromClient[0]!);
      const downBytes = joined(chunker.fromServer[0]!);
      const up = framesOf(upBytes);
      const down = framesOf(downBytes);
      expect(up.frames.length).toBeGreaterThan(1);
      expect(up.frames.slice(1).every((f) => (f[3]! & FLAG_SEALED) !== 0)).toBe(
        true,
      );
      expect(
        down.frames.slice(1).every((f) => (f[3]! & FLAG_SEALED) !== 0),
      ).toBe(true);
      expect(contains(upBytes, MARKER)).toBe(false);
      expect(contains(downBytes, MARKER)).toBe(false);
      // The hello asked for it, and the welcome agreed: both in the clear.
      expect(contains(up.frames[0]!, '"seal":true')).toBe(true);
      expect(contains(down.frames[0]!, '"seal":true')).toBe(true);
    },
  );
  if (lan === undefined) {
    console.warn("SKIP the sealed tcp:// test: no non-loopback IPv4 address");
  }

  it("runs a job over a Unix socket, and tcpExecute names the same transport", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bun-jobs-tcp-"));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, "executor.sock");
    const server = serve({ unix: path, port: undefined });
    expect(server.url.href).toBe(`unix://${path}`);
    expect(server.port).toBeUndefined();
    const jobs = context();
    const w = worker(jobs, { provider: tcpExecute({ url: server.url.href }) });
    const record = await runs(jobs, { marker: MARKER });
    expect(record.returnValue).toEqual({ marker: MARKER });
    expect(w.target.remote).toMatchObject({ binding: "tcp" });
  });

  it.skipIf(lan === undefined)(
    "a tampered sealed frame ends its session; the worker opens another and the job completes (control: no tampering, one connection)",
    async () => {
      const server = serve({ hostname: lan! });
      // Flip one byte of the gateway's third frame onwards: past the
      // preface (8) and the hello, inside a sealed frame.
      let flipped = false;
      const chunker = relay(server.port!, lan!, {
        tamper: (from, connection, offset, bytes) => {
          // Byte 400 of the first connection: past the preface (8) and
          // the hello (about 260), inside the first sealed frame.
          const at = 400 - offset;
          if (
            from === "client" &&
            connection === 0 &&
            !flipped &&
            at >= 0 &&
            at < bytes.length
          ) {
            flipped = true;
            bytes[at]! ^= 0x01;
          }
          return bytes;
        },
        chunkBytes: 4096,
      });
      const jobs = context();
      worker(jobs, { url: `tcp://${lan}:${chunker.port}` });
      // The canary is off, so the first frames past the hello are the job's.
      const record = await runs(jobs, { marker: "x".repeat(600) }, 15_000);
      expect(record.returnValue).toEqual({ marker: "x".repeat(600) });
      expect(flipped).toBe(true);
      expect(chunker.accepted).toBeGreaterThan(1);

      const clean = serve({ hostname: lan! });
      const control = relay(clean.port!, lan!, { chunkBytes: 4096 });
      const other = context();
      worker(other, { url: `tcp://${lan}:${control.port}` });
      await runs(other, { marker: "x".repeat(600) });
      expect(control.accepted).toBe(1);
    },
    20_000,
  );

  it("refuses an executor that will not seal when the path is not confidential", async () => {
    // A hand-made executor: it welcomes a sealing hello without `seal`.
    const keys = [utf8(SECRET)];
    const listener = Bun.listen<{
      writer: FrameWriter;
      reader: FrameReader;
      channel: SessionChannel;
    }>({
      hostname: lan ?? "127.0.0.1",
      port: 0,
      socket: {
        open(socket) {
          const writer = new FrameWriter(socket, 1 << 22);
          writer.preface();
          socket.data = {
            writer,
            reader: new FrameReader(1 << 24),
            channel: new SessionChannel({
              role: "e",
              keys,
              mac: nodeHmacSha256,
              encoding: "binary",
              send: async (frame) => writer.send(frame),
            }),
          };
        },
        async data(socket, chunk) {
          for (const frame of socket.data.reader.push(chunk)) {
            const opened = await socket.data.channel.receiveHandshake(
              frame,
              HELLO_SID,
            );
            if (!opened.ok) {
              socket.terminate();
              return;
            }
            const hello = JSON.parse(
              new TextDecoder().decode(frame.subarray(48, frame.length - 32)),
            );
            const now = Date.now();
            await socket.data.channel.handshake(
              {
                op: "welcome",
                v: 1,
                protocol: 1,
                role: "executor",
                nonce: createFrameNonce(),
                names: ["echo"],
                maxBatch: 1,
                maxDurationMs: 60_000,
                maxMessageBytes: 1_000_000,
                capacity: { inFlight: 0, max: 1, accepting: true },
                resumed: null,
                now,
                at: now,
              },
              hello.nonce,
            );
          }
        },
        drain(socket) {
          socket.data.writer.drain();
        },
      },
    });
    cleanup.push(() => listener.stop(true));
    const { logger, events } = createTestLogger();
    const jobs = context(logger);
    // Through a non-loopback address when there is one; on loopback the
    // gateway does not ask, and the same executor is accepted (the control).
    worker(jobs, { url: `tcp://${lan ?? "127.0.0.1"}:${listener.port}` });
    const job = await jobs.queue("media").add("echo", 1);
    if (lan === undefined) {
      return;
    }
    await waitFor(
      () => events.some((event) => /would not seal/.test(event.message)),
      {
        timeout: 5_000,
        message: () => JSON.stringify(events.map((e) => e.message)),
      },
    );
    expect((await jobs.queue("media").getJob(job.id))?.state).not.toBe(
      "completed",
    );
  }, 10_000);

  it("listens on a Linux abstract name, which a raw client reaches (no unix: URL names one yet)", async () => {
    if (process.platform !== "linux") {
      return;
    }
    const name = `\0bun-jobs-test-${process.pid}-${Date.now()}`;
    const server = serve({ unix: name, port: undefined });
    expect(server.url.protocol).toBe("unix:");
    const got = Promise.withResolvers<Uint8Array>();
    const socket = await Bun.connect({
      unix: name,
      socket: { data: (_socket, chunk) => got.resolve(chunk) },
    });
    cleanup.push(() => socket.terminate());
    expect(new TextDecoder().decode((await got.promise).subarray(0, 8))).toBe(
      "BJRP/1\r\n",
    );
  });

  it("answers /healthz and /readyz on healthPort, and nothing else there", async () => {
    const server = serve({ hostname: "127.0.0.1", healthPort: 0 });
    expect(server.health).toBeDefined();
    const base = server.health!.url;
    expect((await fetch(new URL("/healthz", base))).status).toBe(200);
    expect(await (await fetch(new URL("/readyz", base))).json()).toMatchObject({
      ready: true,
    });
    expect((await fetch(new URL("/invoke", base))).status).toBe(404);
  });

  it("stop() ends the sessions and stops listening", async () => {
    const server = serveTcp(executor(), { port: 0, hostname: "127.0.0.1" });
    const jobs = context();
    worker(jobs, { url: `tcp://127.0.0.1:${server.port}` });
    await runs(jobs, { n: 1 });
    await server.stop();
    await expect(
      Bun.connect({
        hostname: "127.0.0.1",
        port: server.port!,
        socket: { data() {} },
      }),
    ).rejects.toThrow();
  });

  it("works with a rotation list: a worker on the old key, an executor on both", async () => {
    const fresh = "fresh-secret-0123456789abcdefghijklmn";
    const server = serve({ hostname: "127.0.0.1" }, [fresh, SECRET]);
    const jobs = context();
    worker(jobs, { url: `tcp://127.0.0.1:${server.port}` });
    const record = await runs(jobs, { n: 1 });
    expect(record.returnValue).toEqual({ n: 1 });
  });
});

/** A self-signed certificate and key for `name` (and 127.0.0.1), or `undefined` without openssl. */
function selfSigned(
  dir: string,
  name: string,
): { cert: string; key: string } | undefined {
  const made = Bun.spawnSync([
    "openssl",
    "req",
    "-x509",
    "-newkey",
    "ec",
    "-pkeyopt",
    "ec_paramgen_curve:prime256v1",
    "-nodes",
    "-days",
    "1",
    "-subj",
    `/CN=${name}`,
    "-addext",
    `subjectAltName=DNS:${name},IP:127.0.0.1`,
    "-keyout",
    join(dir, `${name}.key`),
    "-out",
    join(dir, `${name}.pem`),
  ]);
  if (made.exitCode !== 0) {
    return undefined;
  }
  return {
    cert: readFileSync(join(dir, `${name}.pem`), "utf8"),
    key: readFileSync(join(dir, `${name}.key`), "utf8"),
  };
}

describe("tcp+tls", () => {
  let dir = "";
  let server: { cert: string; key: string } | undefined;
  let client: { cert: string; key: string } | undefined;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "bun-jobs-tcp-tls-"));
    server = selfSigned(dir, "executor.test");
    client = selfSigned(dir, "worker.test");
    if (server === undefined || client === undefined) {
      console.warn("SKIP the tcp+tls tests: openssl is not available");
    }
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** Whether a job settles as completed within `ms`. */
  async function completesWithin(jobs: BunJobs, ms: number): Promise<boolean> {
    const job = await jobs.queue("media").add("echo", { n: 1 });
    const until = Date.now() + ms;
    while (Date.now() < until) {
      if ((await jobs.queue("media").getJob(job.id))?.state === "completed") {
        return true;
      }
      await Bun.sleep(20);
    }
    return false;
  }

  it("a worker given the CA and the name reaches the executor; one without the CA, or with the wrong name, does not", async () => {
    if (server === undefined) {
      return;
    }
    const served = serve({ hostname: "127.0.0.1", tls: server });
    expect(served.url.protocol).toBe("tcp+tls:");
    const url = `tcp+tls://127.0.0.1:${served.port}`;

    const trusted = context();
    worker(trusted, {
      url,
      tls: { ca: server.cert, serverName: "executor.test" },
    });
    expect(await completesWithin(trusted, 8_000)).toBe(true);

    // The controls: the same server, refused for its certificate.
    const untrusting = context();
    worker(untrusting, { url });
    const misnamed = context();
    worker(misnamed, {
      url,
      tls: { ca: server.cert, serverName: "elsewhere.test" },
    });
    expect(await completesWithin(untrusting, 600)).toBe(false);
    expect(await completesWithin(misnamed, 200)).toBe(false);
  });

  it("negotiates ALPN bun-jobs/1, and sends the preface after the handshake", async () => {
    if (server === undefined) {
      return;
    }
    const served = serve({ hostname: "127.0.0.1", tls: server });
    const got = Promise.withResolvers<{ alpn: unknown; bytes: Uint8Array }>();
    const socket = await Bun.connect({
      hostname: "127.0.0.1",
      port: served.port!,
      tls: {
        ca: server.cert,
        serverName: "executor.test",
        ALPNProtocols: new Uint8Array([
          10,
          ...new TextEncoder().encode("bun-jobs/1"),
        ]),
      },
      socket: {
        data(connected, chunk) {
          got.resolve({ alpn: connected.alpnProtocol, bytes: chunk });
        },
      },
    });
    cleanup.push(() => socket.terminate());
    const { alpn, bytes } = await got.promise;
    expect(alpn).toBe("bun-jobs/1");
    expect(new TextDecoder().decode(bytes.subarray(0, 8))).toBe("BJRP/1\r\n");
  });

  it("requires a client certificate when tls.ca is set: with one it runs, without one it does not", async () => {
    if (server === undefined || client === undefined) {
      return;
    }
    const served = serve({
      hostname: "127.0.0.1",
      tls: { ...server, ca: client.cert },
    });
    const url = `tcp+tls://127.0.0.1:${served.port}`;
    const mutual = context();
    worker(mutual, {
      provider: tcpExecute({
        url,
        tls: {
          ca: server.cert,
          serverName: "executor.test",
          cert: client.cert,
          key: client.key,
        },
      }),
    });
    expect(await completesWithin(mutual, 8_000)).toBe(true);

    const anonymous = context();
    worker(anonymous, {
      provider: tcpExecute({
        url,
        tls: { ca: server.cert, serverName: "executor.test" },
      }),
    });
    expect(await completesWithin(anonymous, 800)).toBe(false);
  });
});

describe("options", () => {
  it("serveTcp refuses what it cannot serve, before anything listens", () => {
    const ex = executor();
    for (const [options, message] of [
      [{ port: 70_000 }, "port must be a whole number from 0 to 65535"],
      [{ unix: "/tmp/x.sock", port: 1 }, "give unix, or port and hostname"],
      [{ unix: "" }, "unix must be the socket's path"],
      [
        { tls: { cert: "", key: "" } },
        "tls must be { cert, key, ca?, passphrase? }",
      ],
      [
        { maxBufferedBytes: 10 },
        "maxBufferedBytes must be a whole number of bytes, at least 65536",
      ],
      [{ maxFrameBytes: 2 ** 33 }, "maxFrameBytes must be at most 4294967295"],
    ] as const) {
      expect(
        () => serveTcp(ex, options as never),
        JSON.stringify(options),
      ).toThrow(message);
    }
    expect(() => serveTcp((() => {}) as never)).toThrow(ConfigError);
  });

  it("a worker's tcp URL takes no binding or headers, and tls only with tcp+tls:", () => {
    const jobs = context();
    const make = (target: Record<string, unknown>) => () =>
      jobs.remoteWorker("media", { secret: SECRET, ...target } as never);
    expect(make({ url: "tcp://127.0.0.1:1", binding: "http" })).toThrow(
      "binding applies to an https: url",
    );
    expect(make({ url: "tcp://127.0.0.1:1", headers: { a: "b" } })).toThrow(
      "a tcp session has no headers",
    );
    expect(make({ url: "unix:///run/x.sock", tls: { ca: "x" } })).toThrow(
      "tls applies to a tcp+tls: url",
    );
    expect(make({ url: "tcp://127.0.0.1:1/jobs" })).toThrow("has no path");
    expect(make({ url: "ftp://127.0.0.1:1" })).toThrow(
      "https:, wss:, tcp+tls: or tcp: (or http: or ws: to a loopback address), or ws+unix: or unix: for a Unix socket",
    );
  });

  it("tcpExecute validates its config", () => {
    expect(() => tcpExecute({ url: "https://x.example" })).toThrow(
      "scheme must be tcp+tls:, tcp: or unix:",
    );
    expect(() =>
      tcpExecute({ url: "tcp://10.0.0.1:1", tls: { ca: "x" } }),
    ).toThrow("tls applies to a tcp+tls: URL only");
    expect(() =>
      tcpExecute({ url: "tcp+tls://x.internal", tls: { cert: "c" } }),
    ).toThrow("tls.cert and tls.key go together");
    expect(() => tcpExecute({ url: "tcp://x:1", port: 1 } as never)).toThrow(
      "tcpExecute does not take port",
    );
    expect(tcpExecute({ url: "tcp+tls://x.internal" }).provider.name).toBe(
      "@bunnery/jobs:tcp",
    );
  });
});
