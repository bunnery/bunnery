/**
 * The refusal frame on a binary channel: an executor that refuses a `hello`
 * it verified answers with a `close` in the welcome's place, MAC'd with the
 * hello's nonce under the key that verified it, because TCP has no close
 * reason. A `hello` it cannot verify gets no frame at all: it would MAC
 * something under a nonce nobody vouched for. On the worker's side a
 * verified refusal opens the breaker at once, naming the code.
 */

import type { Socket } from "bun";
import type { FrameMessage } from "../../lib/remote/protocol/frame";
import type { RemoteTcpServer } from "../../lib/remote/serve";
import { createTestLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { BunJobs, MemoryDriver } from "../../lib/index";
import { createRemoteExecutor } from "../../lib/remote";
import { FLAG_HANDSHAKE } from "../../lib/remote/protocol/binary";
import { nodeHmacSha256 } from "../../lib/remote/host/mac";
import { utf8 } from "../../lib/remote/mac";
import { createFrameNonce, HELLO_SID } from "../../lib/remote/protocol/frame";
import { SessionChannel } from "../../lib/remote/protocol/session";
import { FrameReader, FrameWriter } from "../../lib/providers/tcp/socket";
import { serveTcp } from "../../lib/remote/serve";
import { testNamespace, waitFor } from "../helpers";
import { SECRET } from "../helpers/remoteExecutor";

const cleanup: (() => unknown)[] = [];

afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) {
    await step();
  }
});

/** An executor served over loopback TCP, stopped after the test. */
function served(): RemoteTcpServer {
  const server = serveTcp(
    createRemoteExecutor({
      secret: SECRET,
      handlers: { echo: async (job) => job.data },
    }),
    { port: 0, hostname: "127.0.0.1" },
  );
  cleanup.push(() => server.stop(true));
  return server;
}

/** A gateway's hello, `skewS` seconds off this machine's clock. */
function hello(nonce: string, skewS = 0): FrameMessage {
  return {
    op: "hello",
    v: 1,
    protocols: [1],
    role: "gateway",
    nonce,
    t: Math.floor(Date.now() / 1000) + skewS,
    at: Date.now(),
  };
}

/** What a raw client got back for one hello. */
interface Answer {
  /** Every frame the executor sent, after its preface. */
  frames: Uint8Array[];
  /** Whether the executor closed the connection. */
  closed: boolean;
  /** The first frame as the gateway verifies it, when there is one. */
  verified?: Awaited<ReturnType<SessionChannel["receiveHandshake"]>>;
}

/** Dials `port`, sends `message` as a hello MAC'd under `secret`, and reads until the executor closes. */
async function dialWith(
  port: number,
  message: FrameMessage,
  secret = SECRET,
): Promise<Answer> {
  const reader = new FrameReader(1 << 24);
  const frames: Uint8Array[] = [];
  const done = Promise.withResolvers<void>();
  let hungUp = false;
  const socket: Socket<undefined> = await Bun.connect({
    hostname: "127.0.0.1",
    port,
    socket: {
      data(_socket, chunk) {
        // The reader takes the executor's preface itself.
        frames.push(...reader.push(chunk));
        if (frames.some((frame) => json(frame).op === "welcome")) {
          // Welcomed: the session stays open, so there is no close to wait for.
          done.resolve();
        }
      },
      end(s) {
        s.end();
      },
      close() {
        hungUp = true;
        done.resolve();
      },
    },
  });
  cleanup.push(() => socket.terminate());
  const writer = new FrameWriter(socket as never, 1 << 22);
  writer.preface();
  const channel = new SessionChannel({
    role: "g",
    keys: [utf8(secret)],
    mac: nodeHmacSha256,
    encoding: "binary",
    send: async (frame) => writer.send(frame),
  });
  await channel.handshake(message, HELLO_SID);
  await Promise.race([done.promise, Bun.sleep(3_000)]);
  const answer: Answer = { frames, closed: hungUp };
  if (frames[0] !== undefined) {
    // Verified as the gateway would, under the real secret.
    const verifier = new SessionChannel({
      role: "g",
      keys: [utf8(SECRET)],
      mac: nodeHmacSha256,
      encoding: "binary",
      send: async () => {},
    });
    answer.verified = await verifier.receiveHandshake(
      frames[0],
      message.nonce as string,
    );
  }
  return answer;
}

/** A frame's message, MAC'd binary frames only. */
function json(frame: Uint8Array): Record<string, unknown> {
  return JSON.parse(
    new TextDecoder().decode(frame.subarray(48, frame.length - 32)),
  );
}

describe("serveTcp refusing a hello it verified", () => {
  it("answers a hello ten minutes off with a MAC'd close in the welcome's place (control: an hour-free hello is welcomed)", async () => {
    const server = served();
    const welcomed = await dialWith(server.port!, hello(createFrameNonce()));
    expect(welcomed.verified?.ok).toBe(true);
    expect(json(welcomed.frames[0]!).op).toBe("welcome");

    const nonce = createFrameNonce();
    const answer = await dialWith(server.port!, hello(nonce, 600));
    expect(answer.closed).toBe(true);
    expect(answer.frames).toHaveLength(1);
    const frame = answer.frames[0]!;
    expect(frame[3]! & FLAG_HANDSHAKE).not.toBe(0);
    expect(answer.verified).toMatchObject({
      ok: true,
      message: { op: "close", code: "SIGNATURE_TIMESTAMP" },
    });
  });

  it("answers a replayed hello with REPLAYED, on its second connection", async () => {
    const server = served();
    const message = hello(createFrameNonce());
    expect((await dialWith(server.port!, message)).verified).toMatchObject({
      ok: true,
      message: { op: "welcome" },
    });
    expect((await dialWith(server.port!, message)).verified).toMatchObject({
      ok: true,
      message: { op: "close", code: "REPLAYED" },
    });
  });

  it("answers no protocol in common with UNSUPPORTED_PROTOCOL and the versions it speaks", async () => {
    const server = served();
    const answer = await dialWith(server.port!, {
      ...hello(createFrameNonce()),
      protocols: [9],
    });
    expect(answer.verified).toMatchObject({
      ok: true,
      message: { op: "close", code: "UNSUPPORTED_PROTOCOL", supported: [1] },
    });
  });

  it("sends nothing for a hello it cannot verify: it closes, and MACs nothing for a stranger", async () => {
    const server = served();
    const answer = await dialWith(
      server.port!,
      hello(createFrameNonce()),
      "another-secret-not-the-executors-0123",
    );
    expect(answer.closed).toBe(true);
    expect(answer.frames).toHaveLength(0);
  });
});

/**
 * A hand-made executor that answers every hello with `answer`'s frame, or
 * closes without one.
 */
function fakeExecutor(
  answer: (nonce: string) => FrameMessage | undefined,
  secret = SECRET,
) {
  interface State {
    writer: FrameWriter;
    reader: FrameReader;
    channel: SessionChannel;
  }
  const listener = Bun.listen<State>({
    hostname: "127.0.0.1",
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
            keys: [utf8(secret)],
            mac: nodeHmacSha256,
            encoding: "binary",
            send: async (frame) => writer.send(frame),
          }),
        };
      },
      async data(socket, chunk) {
        const bytes = socket.data.reader.push(chunk);
        for (const frame of bytes) {
          const sent = json(frame);
          const reply = answer(sent.nonce as string);
          if (reply !== undefined) {
            await socket.data.channel.handshake(reply, sent.nonce as string);
          }
          await socket.data.writer.flushed();
          socket.shutdown();
        }
      },
      drain(socket) {
        socket.data.writer.drain();
      },
    },
  });
  cleanup.push(() => listener.stop(true));
  return listener;
}

/** A worker on a loopback tcp url, its probes off; its logger's events. */
function workerOn(port: number) {
  const { logger, events } = createTestLogger();
  const jobs = new BunJobs({
    namespace: testNamespace("rtcpx"),
    driver: new MemoryDriver(),
    logger,
  });
  cleanup.push(() => jobs.close({ timeout: 100 }));
  const worker = jobs.remoteWorker(
    "media",
    {
      url: `tcp://127.0.0.1:${port}`,
      secret: SECRET,
      health: { canary: false, readinessIntervalMs: 0 },
    } as never,
    { pollInterval: 5, maxBlock: 10, publish: true },
  );
  void worker.run();
  cleanup.push(() => worker.close({ force: true }));
  return { jobs, events };
}

/** The first error a worker logged, after adding a job for it. */
async function firstError(port: number): Promise<string> {
  const { jobs, events } = workerOn(port);
  await jobs.queue("media").add("echo", 1);
  await waitFor(() => events.some((event) => event.level === "error"), {
    timeout: 8_000,
    message: () => JSON.stringify(events.map((event) => event.message)),
  });
  return events.find((event) => event.level === "error")!.message;
}

describe("a worker reading a refusal over tcp", () => {
  it("opens its breaker at once on a verified refusal, naming the code and its cause", async () => {
    const listener = fakeExecutor(() => ({
      op: "close",
      code: "SIGNATURE_TIMESTAMP",
      at: Date.now(),
    }));
    const alert = await firstError(listener.port);
    expect(alert).toContain("cannot be used");
    expect(alert).toContain(
      "refused the session's hello (SIGNATURE_TIMESTAMP): the two clocks disagree",
    );
    // One refusal opened it: not five failures in a row.
    expect(alert).not.toContain("in a row");
  });

  it("reads a refusal it cannot verify as a key that is not shared, never as the code it claims", async () => {
    const listener = fakeExecutor(
      () => ({ op: "close", code: "SIGNATURE_TIMESTAMP", at: Date.now() }),
      "a-forger-without-the-secret-0123456789",
    );
    const alert = await firstError(listener.port);
    expect(alert).toContain("does not verify");
    expect(alert).not.toContain("SIGNATURE_TIMESTAMP");
  });

  it("reads a close without a frame as a session closed before its welcome (control: no refusal on the wire)", async () => {
    const listener = fakeExecutor(() => undefined);
    const { jobs, events } = workerOn(listener.port);
    await jobs.queue("media").add("echo", 1);
    await waitFor(
      () => events.some((event) => /before its welcome/.test(event.message)),
      {
        timeout: 8_000,
        message: () => JSON.stringify(events.map((event) => event.message)),
      },
    );
    expect(
      events.some((event) => /refused the session's hello/.test(event.message)),
    ).toBe(false);
  });
});
