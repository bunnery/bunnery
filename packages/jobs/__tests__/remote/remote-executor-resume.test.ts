/**
 * The executor's side of a resume (`acceptSession` with a `hello` that
 * names a session), driven frame by frame over in-memory pairs: what it
 * sends again, when it refuses (`resumed: null`), how it supersedes a
 * channel it still holds, and the outcomes it keeps for `status`.
 */

import type { FrameMessage } from "../../lib/remote/protocol/frame";
import type { SessionPair } from "../helpers/sessionPair";
import { describe, expect, it } from "bun:test";
import { createRemoteExecutor } from "../../lib/remote";
import { nodeHmacSha256 } from "../../lib/remote/host/mac";
import { createFrameNonce, sessionId } from "../../lib/remote/protocol/frame";
import { SessionChannel } from "../../lib/remote/protocol/session";
import { invoke, job, SECRET } from "../helpers/remoteExecutor";
import { sessionPair } from "../helpers/sessionPair";

const KEYS = [new TextEncoder().encode(SECRET)];
const QUEUE = { ns: "ns", queue: "q" };

/** An executor with a gated `slow` handler that counts its runs. */
function executor(options: Record<string, unknown> = {}) {
  const gates: (() => void)[] = [];
  const runs = { count: 0 };
  const handle = createRemoteExecutor({
    secret: SECRET,
    idempotencyTtl: 0,
    ...options,
    handlers: {
      slow: async () => {
        runs.count += 1;
        await new Promise<void>((resolve) => gates.push(resolve));
        return "done";
      },
    },
  });
  return {
    handle,
    runs,
    release: () => {
      for (const open of gates.splice(0)) {
        open();
      }
    },
  };
}

/** One gateway connection: the pair, what arrived, and the welcome. */
interface Dialled {
  pair: SessionPair;
  welcome: FrameMessage;
  received: FrameMessage[];
  closed: Promise<{ clean: boolean; code?: string; reason?: string }>;
  next: (op: string) => Promise<FrameMessage>;
}

/**
 * Dials the executor on a new pair. With `channel` it resumes that
 * channel's session (a `hello` naming it); `received` overrides what it
 * says it delivered.
 */
async function dial(
  handle: ReturnType<typeof executor>["handle"],
  options: {
    channel?: SessionChannel;
    worker?: string;
    received?: number;
  } = {},
): Promise<Dialled & { channel: SessionChannel }> {
  const pair = sessionPair("memory:test");
  const session = handle.acceptSession(pair.executor);
  const fresh = new SessionChannel({
    role: "g",
    keys: KEYS,
    mac: nodeHmacSha256,
    send: pair.gateway.send,
    ackDelayMs: 5,
  });
  const iterator = pair.gateway.frames[Symbol.asyncIterator]();
  const nonce = createFrameNonce();
  const now = Date.now();
  const resuming = options.channel;
  await fresh.handshake({
    op: "hello",
    v: 1,
    protocols: [1],
    role: "gateway",
    nonce,
    t: Math.floor(now / 1_000),
    worker: { id: options.worker ?? "worker-1", key: "svc.media" },
    ...(resuming === undefined
      ? {}
      : {
          resume: {
            sid: resuming.sid,
            received: options.received ?? resuming.delivered,
          },
        }),
    at: now,
  });
  const first = await iterator.next();
  const opened = await fresh.receiveHandshake(first.value, nonce);
  if (!opened.ok) {
    throw new Error(`no welcome: ${opened.detail}`);
  }
  const welcome = opened.message;
  const resumed = welcome.resumed as { received: number } | null;
  let channel = fresh;
  if (resuming !== undefined && resumed !== null) {
    resuming.attach(pair.gateway.send, resumed.received);
    channel = resuming;
  } else {
    await fresh.begin(sessionId(nonce, String(welcome.nonce)));
  }
  const received: FrameMessage[] = [];
  void (async () => {
    for (;;) {
      const next = await iterator.next();
      if (next.done === true) {
        channel.detach();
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
    welcome,
    channel,
    received,
    closed: session.closed,
    async next(op) {
      const deadline = Date.now() + 5_000;
      for (;;) {
        const found = received.find((message) => message.op === op);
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

describe("acceptSession: resuming a session", () => {
  it("sends again what the gateway lost, the very line, under the same session id, and runs the attempt once", async () => {
    const { handle, runs, release } = executor();
    const one = await dial(handle);
    const sid = one.channel.sid;
    expect(sid, "the session id after the handshake").toBeString();
    const attempt = job({ id: "j1", name: "slow" });
    await one.channel.send(invoke([attempt]) as unknown as FrameMessage);
    await one.next("accepted");
    // The outcome is lost on the way, and the channel drops.
    one.pair.hold("g");
    release();
    // The result is sent on the first connection (and held there) before it
    // drops: wait for it, rather than for a fixed time a busy machine can
    // outrun.
    const sentFirst = (): boolean =>
      one.pair.wire.some(
        (frame) => frame.from === "e" && frame.text.includes('"op":"result"'),
      );
    const deadline = Date.now() + 5_000;
    while (!sentFirst() && Date.now() < deadline) {
      await Bun.sleep(5);
    }
    expect(sentFirst(), "the result went out on the first connection").toBe(
      true,
    );
    one.pair.drop();
    expect((await one.closed).clean).toBe(false);
    const two = await dial(handle, { channel: one.channel });
    expect(two.welcome.resumed).toEqual({ sid: sid ?? null, received: 1 });
    expect(two.welcome.features).toMatchObject({ resume: "v1" });
    expect(two.channel).toBe(one.channel);
    const outcome = await two.next("result");
    expect(outcome).toMatchObject({ job: "j1", result: "done" });
    const line = one.pair.wire.find(
      (frame) => frame.from === "e" && frame.text.includes('"op":"result"'),
    )!.text;
    expect(two.pair.wire.map((frame) => frame.text)).toContain(line);
    expect(runs.count).toBe(1);
  });

  it("receives again what it lost of the gateway's: an invoke lost on the way runs once the session resumes", async () => {
    const { handle, runs, release } = executor();
    const one = await dial(handle);
    // The invoke never reaches the executor: the channel drops under it.
    one.pair.hold("e");
    await one.channel.send(
      invoke([job({ id: "j1", name: "slow" })]) as unknown as FrameMessage,
    );
    one.pair.drop();
    await one.closed;
    expect(runs.count).toBe(0);
    const two = await dial(handle, { channel: one.channel });
    expect(two.welcome.resumed).toMatchObject({ received: 0 });
    await two.next("accepted");
    release();
    await two.next("result");
    expect(runs.count).toBe(1);
  });

  it("supersedes a channel it still holds: the old one is closed SUPERSEDED", async () => {
    const { handle, release } = executor();
    const one = await dial(handle);
    await one.channel.send(
      invoke([job({ id: "j1", name: "slow" })]) as unknown as FrameMessage,
    );
    await one.next("accepted");
    // The gateway gave up on a channel the executor still thinks is open.
    one.channel.detach();
    const two = await dial(handle, { channel: one.channel });
    expect(two.welcome.resumed).not.toBeNull();
    expect(await one.closed).toMatchObject({
      clean: false,
      code: "SUPERSEDED",
    });
    release();
    await two.next("result");
  });

  it("refuses a resume by another worker, or from a frame it never sent: a new session, resumed null", async () => {
    const { handle } = executor();
    const one = await dial(handle);
    one.pair.drop();
    await one.closed;
    const other = await dial(handle, {
      channel: one.channel,
      worker: "worker-2",
    });
    expect(other.welcome.resumed).toBeNull();
    const ahead = await dial(handle, { channel: one.channel, received: 99 });
    expect(ahead.welcome.resumed).toBeNull();
    // Negative control: the right worker from the right frame resumes.
    const right = await dial(handle, { channel: one.channel });
    expect(right.welcome.resumed).not.toBeNull();
  });

  it("past resultRetentionMs the session is gone, and status answers from the outcome it kept, without an idempotency store", async () => {
    const { handle, release } = executor({ resultRetentionMs: 1_000 });
    const one = await dial(handle);
    const attempt = job({ id: "j1", name: "slow" });
    await one.channel.send(invoke([attempt]) as unknown as FrameMessage);
    await one.next("accepted");
    one.pair.hold("g");
    release();
    await Bun.sleep(30);
    one.pair.drop();
    await one.closed;
    await Bun.sleep(1_100);
    const two = await dial(handle, { channel: one.channel });
    expect(two.welcome.resumed).toBeNull();
    await two.channel.send({
      op: "status",
      jobs: [
        { queue: QUEUE, job: "j1", attempt: 1 },
        { queue: QUEUE, job: "never", attempt: 1 },
      ],
    });
    const answer = (await two.next("status-result")) as unknown as {
      jobs: { job: string; state: string; outcome?: { result?: unknown } }[];
    };
    expect(answer.jobs[0]).toMatchObject({
      job: "j1",
      state: "done",
      outcome: { result: "done" },
    });
    // Negative control: an attempt it never ran is unknown.
    expect(answer.jobs[1]).toMatchObject({ job: "never", state: "unknown" });
  });

  it("lets go of an outcome once the gateway acknowledges it", async () => {
    const { handle, release } = executor({ heartbeatMs: 1_000 });
    const one = await dial(handle);
    await one.channel.send(
      invoke([job({ id: "j1", name: "slow" })]) as unknown as FrameMessage,
    );
    await one.next("accepted");
    release();
    await one.next("result");
    // The bare ack carries the result's seq; the next heartbeat prunes.
    await Bun.sleep(1_200);
    await one.channel.send({
      op: "status",
      jobs: [{ queue: QUEUE, job: "j1", attempt: 1 }],
    });
    const answer = (await one.next("status-result")) as unknown as {
      jobs: { state: string }[];
    };
    expect(answer.jobs[0].state).toBe("unknown");
  });
});
