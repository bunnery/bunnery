import type { FrameMessage } from "../../lib/remote/protocol/frame";
import { describe, expect, it } from "bun:test";
import { ConfigError } from "../../lib/index";
import { createRemoteExecutor } from "../../lib/remote";
import { nodeHmacSha256 } from "../../lib/remote/host/mac";
import { createFrameNonce, sessionId } from "../../lib/remote/protocol/frame";
import { SessionChannel } from "../../lib/remote/protocol/session";
import {
  invoke,
  job,
  read,
  SECRET,
  signedPost,
} from "../helpers/remoteExecutor";
import { sessionPair } from "../helpers/sessionPair";

/**
 * The executor's side of a session (`acceptSession`), over an in-memory
 * pair: the signed hello and welcome, invokes answered frame by frame,
 * ping and health, a frame that does not verify, and a drain. Also the
 * executor's readiness and drain over HTTP.
 */

const KEYS = [new TextEncoder().encode(SECRET)];

/** An executor with an `echo` and a gated `slow` handler. */
function executor(options: { heartbeatMs?: number } = {}) {
  const gates: (() => void)[] = [];
  const handle = createRemoteExecutor({
    secret: SECRET,
    name: "session-executor",
    maxConcurrency: 2,
    ...options,
    handlers: {
      echo: async (j) => {
        await j.updateProgress(50);
        await j.log("echoing");
        return j.data;
      },
      slow: async () => {
        await new Promise<void>((resolve) => gates.push(resolve));
        return "done";
      },
    },
  });
  return {
    handle,
    release: () => {
      for (const open of gates.splice(0)) {
        open();
      }
    },
  };
}

/** A gateway on one end of a pair, after a verified hello and welcome. */
async function gateway(
  handle: ReturnType<typeof executor>["handle"],
  want: { keepaliveMs?: number } = {},
) {
  const pair = sessionPair("memory:test");
  const session = handle.acceptSession(pair.executor);
  const channel = new SessionChannel({
    role: "g",
    keys: KEYS,
    mac: nodeHmacSha256,
    send: pair.gateway.send,
  });
  const iterator = pair.gateway.frames[Symbol.asyncIterator]();
  const nonce = createFrameNonce();
  const now = Date.now();
  await channel.handshake({
    op: "hello",
    v: 1,
    protocols: [1],
    role: "gateway",
    nonce,
    t: Math.floor(now / 1_000),
    worker: { id: "worker-1", key: "svc.media" },
    want,
    at: now,
  } as FrameMessage);
  const first = await iterator.next();
  const welcome = await channel.receiveHandshake(first.value!, nonce);
  if (!welcome.ok) {
    throw new Error(`no welcome: ${welcome.detail}`);
  }
  await channel.begin(sessionId(nonce, String(welcome.message.nonce)));
  const received: FrameMessage[] = [];
  void (async () => {
    for (;;) {
      const next = await iterator.next();
      if (next.done === true) {
        return;
      }
      const receipt = await channel.receive(next.value);
      if (receipt.kind === "message") {
        received.push(receipt.message);
      }
    }
  })();
  return {
    pair,
    session,
    channel,
    welcome: welcome.message,
    received,
    /** The first received message with `op` (and `job`), once it arrives. */
    async next(op: string, jobId?: string): Promise<FrameMessage> {
      const deadline = Date.now() + 5_000;
      for (;;) {
        const found = received.find(
          (message) =>
            message.op === op && (jobId === undefined || message.job === jobId),
        );
        if (found !== undefined) {
          return found;
        }
        if (Date.now() > deadline) {
          throw new Error(
            `no ${op}: got ${received.map((message) => message.op).join(", ")}`,
          );
        }
        await Bun.sleep(5);
      }
    },
  };
}

describe("acceptSession: the executor's side of a session", () => {
  it("welcomes a signed hello with the session feature and its timing", async () => {
    const { handle } = executor({ heartbeatMs: 2_000 });
    const side = await gateway(handle, { keepaliveMs: 5_000 });
    expect(side.welcome).toMatchObject({
      op: "welcome",
      role: "executor",
      protocol: 1,
      features: { session: "v1" },
      timing: { keepaliveMs: 5_000, heartbeatMs: 5_000 },
      resumed: null,
    });
    expect(side.session.label).toBe("memory:test");
    await side.session.close();
  });

  it("keeps its own heartbeat when the gateway asks for a shorter one", async () => {
    const { handle } = executor({ heartbeatMs: 3_000 });
    const side = await gateway(handle, { keepaliveMs: 1_000 });
    expect(side.welcome).toMatchObject({ timing: { heartbeatMs: 3_000 } });
    await side.session.close();
  });

  it("runs an invoke, sending accepted, progress, log and the outcome", async () => {
    const { handle } = executor();
    const side = await gateway(handle);
    const one = job({ name: "echo", data: { n: 1 } });
    await side.channel.send(invoke([one]) as unknown as FrameMessage);
    expect(await side.next("accepted", one.id)).toMatchObject({
      attempt: 1,
      fence: one.fence,
    });
    expect(await side.next("progress", one.id)).toMatchObject({ progress: 50 });
    expect(await side.next("log", one.id)).toMatchObject({
      message: "echoing",
    });
    expect(await side.next("result", one.id)).toMatchObject({
      result: { n: 1 },
    });
    await side.session.close();
  });

  it("answers ping and health", async () => {
    const { handle } = executor();
    const side = await gateway(handle);
    await side.channel.send({ op: "ping", id: "p1", at: Date.now() });
    expect(await side.next("pong")).toMatchObject({
      id: "p1",
      capacity: { max: 2 },
    });
    await side.channel.send({ op: "health", id: "h1", at: Date.now() });
    expect(await side.next("health-result")).toMatchObject({
      id: "h1",
      ok: true,
    });
    await side.session.close();
  });

  it("closes the session on a frame that does not verify", async () => {
    const { handle } = executor();
    const side = await gateway(handle);
    side.pair.tamper = (from, text) =>
      from === "g" ? text.replace(/.$/, text.endsWith("A") ? "B" : "A") : text;
    await side.channel.send({ op: "ping", id: "p2", at: Date.now() });
    const closed = await side.session.closed;
    expect(closed.clean).toBe(false);
    expect(closed.code).toBe("SIGNATURE_INVALID");
  });

  it("refuses a hello signed with another key, answering nothing", async () => {
    const { handle } = executor();
    const pair = sessionPair();
    const session = handle.acceptSession(pair.executor);
    const forged = new SessionChannel({
      role: "g",
      keys: [new TextEncoder().encode("another-secret-0123456789abcdefg")],
      mac: nodeHmacSha256,
      send: pair.gateway.send,
    });
    const now = Date.now();
    await forged.handshake({
      op: "hello",
      v: 1,
      protocols: [1],
      role: "gateway",
      nonce: createFrameNonce(),
      t: Math.floor(now / 1_000),
      at: now,
    } as FrameMessage);
    const closed = await session.closed;
    expect(closed.clean).toBe(false);
    expect(pair.wire.filter((frame) => frame.from === "e")).toHaveLength(0);
  });

  it("refuses an io of the wrong shape with a ConfigError", () => {
    const { handle } = executor();
    expect(() => handle.acceptSession({} as never)).toThrow(ConfigError);
    expect(() => handle.acceptSession({} as never)).toThrow(
      "acceptSession() takes { capabilities, label, send, frames, close }: frames an async iterable of the gateway's frames",
    );
  });
});

describe("drain", () => {
  it("turns new work away, says it is not ready, waits for what runs, then closes the sessions", async () => {
    const { handle, release } = executor();
    const side = await gateway(handle);
    const running = job({ name: "slow" });
    await side.channel.send(invoke([running]) as unknown as FrameMessage);
    await side.next("accepted", running.id);
    expect(await handle.readiness()).toEqual({
      ready: true,
      capacity: { inFlight: 1, max: 2 },
    });

    const drained = handle.drain({ graceMs: 5_000 });
    expect(await side.next("close")).toMatchObject({ drain: true });
    expect(await handle.readiness()).toMatchObject({
      ready: false,
      reason: "draining",
    });
    const late = job({ name: "echo" });
    await side.channel.send(invoke([late]) as unknown as FrameMessage);
    expect(await side.next("rejected", late.id)).toMatchObject({
      code: "DRAINING",
    });

    const ready = await handle(new Request("http://executor.test/readyz"));
    expect(ready.status).toBe(503);
    expect(await ready.text()).toContain("draining");

    release();
    expect(await side.next("result", running.id)).toMatchObject({
      result: "done",
    });
    await drained;
    const closed = await side.session.closed;
    expect(closed.code).toBe("DRAINING");
  });

  it("answers an HTTP invoke after it with DRAINING, and its health op with ok false", async () => {
    const { handle } = executor();
    await handle.drain({ graceMs: 0 });
    const one = job({ name: "echo" });
    const answer = await read(
      await handle(
        await signedPost("http://executor.test/jobs", invoke([one])),
      ),
    );
    expect(answer.status).toBe(200);
    expect(answer.body.outcomes).toEqual([
      expect.objectContaining({ op: "rejected", code: "DRAINING" }),
    ]);
    const health = await read(
      await handle(
        await signedPost("http://executor.test/jobs", {
          v: 1,
          op: "health",
          id: "hl_drain",
          at: Date.now(),
        }),
      ),
    );
    expect(health.body).toMatchObject({
      op: "health-result",
      ok: false,
      capacity: { accepting: false },
    });
  });

  it("ends at the grace even while work runs", async () => {
    const { handle, release } = executor();
    const side = await gateway(handle);
    const running = job({ name: "slow" });
    await side.channel.send(invoke([running]) as unknown as FrameMessage);
    await side.next("accepted", running.id);
    const started = Date.now();
    await handle.drain({ graceMs: 200 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(150);
    expect(Date.now() - started).toBeLessThan(2_000);
    release();
  });

  it("refuses a graceMs that is not a whole number of ms", async () => {
    const { handle } = executor();
    await expect(handle.drain({ graceMs: -1 })).rejects.toThrow(ConfigError);
  });
});

describe("heartbeatMs", () => {
  it("is between 1 s and 60 s", () => {
    for (const heartbeatMs of [999, 60_001, 1.5]) {
      expect(() =>
        createRemoteExecutor({ secret: SECRET, heartbeatMs, handlers: {} }),
      ).toThrow(ConfigError);
    }
    expect(() =>
      createRemoteExecutor({
        secret: SECRET,
        heartbeatMs: 1_000,
        handlers: {},
      }),
    ).not.toThrow();
  });
});
