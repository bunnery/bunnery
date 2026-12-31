/**
 * A minimal executor that dials in to a listening worker, written by hand
 * so the gateway's side is what a test checks: it sends its `hello`,
 * verifies the `welcome`, answers `invoke`, `ping` and `status`, and sends
 * heartbeats and results when told to. Over any channel: an in-memory
 * pair's executor end, a WebSocket client, or (with `encoding: "binary"`)
 * a TCP connection, whose sessions may be sealed.
 */

import type { DuplexSession } from "../../lib/provider/index";
import type { FrameMessage } from "../../lib/remote/protocol/frame";
import { nodeAesGcm } from "../../lib/remote/host/aead";
import { nodeHmacSha256 } from "../../lib/remote/host/mac";
import {
  createFrameNonce,
  HELLO_SID,
  sessionId,
} from "../../lib/remote/protocol/frame";
import { SessionChannel } from "../../lib/remote/protocol/session";
import { SECRET } from "./remoteExecutor";

/** The worker's key, as bytes. */
export const DIAL_KEYS = [new TextEncoder().encode(SECRET)];

/** What a fake executor's `hello` says, beside the protocol's own members. */
export interface DialOptions {
  name?: string;
  executor?: string;
  max?: number;
  keys?: Uint8Array[];
  role?: "executor" | "gateway";
  omitDocument?: boolean;
  nonce?: string;
  resume?: { sid: string; received: number };
  /** The channel of the session being resumed. */
  channel?: SessionChannel;
  /** Finish each job as soon as it arrives. */
  auto?: boolean;
  /** Ask for a sealed session. */
  seal?: boolean;
  /** The frames: `"binary"` for a stream binding such as tcp. Default `"text"`. */
  encoding?: "text" | "binary";
  /** What `auto` finishes each job with. Default `"done"`. */
  result?: unknown;
}

/** A minimal executor that dialled in: runs nothing, answers what it is told to. */
export async function dialIn(
  pair: { readonly executor: Pick<DuplexSession, "send" | "frames"> },
  options: DialOptions = {},
) {
  const binary =
    options.encoding === "binary"
      ? { encoding: "binary" as const, aesGcm: nodeAesGcm }
      : {};
  const channel =
    options.resume === undefined
      ? new SessionChannel({
          role: "e",
          keys: options.keys ?? DIAL_KEYS,
          mac: nodeHmacSha256,
          ...binary,
          send: (frame) => pair.executor.send(frame),
        })
      : options.channel!;
  const max = options.max ?? 2;
  const running = new Map<string, { attempt: number; fence: string }>();
  const nonce = options.nonce ?? createFrameNonce();
  const now = Date.now();
  const hello = {
    op: "hello",
    v: 1,
    protocols: [1],
    role: options.role ?? "executor",
    nonce,
    t: Math.floor(now / 1000),
    ...(options.executor === undefined ? {} : { executor: options.executor }),
    ...(options.omitDocument === true
      ? {}
      : {
          name: options.name ?? "media-executor",
          names: ["*"],
          maxBatch: 1,
          maxDurationMs: 60_000,
          capacity: { inFlight: 0, max },
          features: { resume: "1" },
        }),
    ...(options.resume === undefined ? {} : { resume: options.resume }),
    ...(options.seal === true ? { seal: true } : {}),
    at: now,
  } as unknown as FrameMessage;
  const iterator = pair.executor.frames[Symbol.asyncIterator]();
  // A hello is MAC'd under "-": sent outside any session.
  const throwaway = new SessionChannel({
    role: "e",
    keys: options.keys ?? DIAL_KEYS,
    mac: nodeHmacSha256,
    ...binary,
    send: (frame) => pair.executor.send(frame),
  });
  await throwaway.handshake(hello, HELLO_SID);
  const first = await Promise.race([
    iterator.next(),
    Bun.sleep(2_000).then(() => "timeout" as const),
  ]);
  if (first === "timeout" || first.done === true) {
    return {
      welcome: undefined,
      channel,
      running,
      nonce,
      sid: "",
      finish: async () => {},
      fail: async () => {},
      heartbeat: async () => {},
    };
  }
  const opened = await throwaway.receiveHandshake(first.value, nonce);
  if (!opened.ok) {
    throw new Error(`the welcome does not verify: ${opened.detail}`);
  }
  const welcome = opened.message;
  const sid =
    options.resume?.sid ??
    (welcome.op === "welcome" ? sessionId(nonce, String(welcome.nonce)) : "");
  // A refusal may come in the welcome's place (a binary binding's signed
  // `close`): nothing to begin then.
  if (welcome.op === "welcome" && options.resume === undefined) {
    await channel.begin(sid, welcome.seal === true);
  } else if (welcome.op === "welcome") {
    const resumed = welcome.resumed as { received: number } | null;
    if (resumed !== null) {
      channel.attach((frame) => pair.executor.send(frame), resumed.received);
    }
  }
  /** Sends a heartbeat; `inFlight` beyond what runs here is other workers'. */
  const heartbeat = (inFlight = running.size) =>
    channel
      .send({
        op: "heartbeat",
        running: [...running.keys()].map((job) => ({ job, attempt: 1 })),
        capacity: { inFlight, max },
        at: Date.now(),
      } as unknown as FrameMessage)
      .catch(() => {});
  const finish = async (job: string, result: unknown = "done") => {
    const held = running.get(job);
    if (held === undefined) {
      throw new Error(`no job ${job} runs here`);
    }
    running.delete(job);
    await channel.send({
      op: "result",
      job,
      attempt: held.attempt,
      fence: held.fence,
      status: "completed",
      result,
      at: Date.now(),
    } as unknown as FrameMessage);
  };
  /** Fails an attempt with the outcome's `status` and `error` as given. */
  const fail = async (
    job: string,
    status: "failed" | "failed-fatal",
    error: { name: string; message: string; code?: string },
  ) => {
    const held = running.get(job);
    if (held === undefined) {
      throw new Error(`no job ${job} runs here`);
    }
    running.delete(job);
    await channel.send({
      op: "fail",
      job,
      attempt: held.attempt,
      fence: held.fence,
      status,
      error,
      at: Date.now(),
    } as unknown as FrameMessage);
  };
  void (async () => {
    for (;;) {
      const next = await iterator.next();
      if (next.done === true) {
        return;
      }
      const receipt = await channel.receive(next.value);
      if (receipt.kind !== "message") {
        continue;
      }
      const message = receipt.message;
      if (message.op === "invoke") {
        for (const job of message.jobs as {
          id: string;
          attempt: number;
          fence: string;
        }[]) {
          running.set(job.id, { attempt: job.attempt, fence: job.fence });
          await channel.send({
            op: "accepted",
            job: job.id,
            attempt: job.attempt,
            fence: job.fence,
            at: Date.now(),
          } as unknown as FrameMessage);
          if (options.auto === true) {
            await finish(job.id, options.result ?? "done");
          }
        }
      } else if (message.op === "ping") {
        await channel
          .send({ op: "pong", id: message.id, at: Date.now() })
          .catch(() => {});
      } else if (message.op === "status") {
        await channel
          .send({ op: "status-result", jobs: [], at: Date.now() } as never)
          .catch(() => {});
      }
    }
  })();
  return { welcome, channel, running, nonce, sid, finish, fail, heartbeat };
}
