/**
 * The executor's half of a session: the protocol over any channel that
 * carries frames both ways, which `RemoteExecutor.acceptSession(io)` runs.
 *
 * The gateway dials and sends `hello` (MAC'd with `-`, fresh by its `t` and
 * single-use by its `nonce`); this side answers `welcome` (MAC'd with the
 * `hello`'s nonce), and from then on every frame is MAC'd under the session
 * id and sequenced. It runs each `invoke`'s jobs as the fetch handler does,
 * sending `accepted`, `progress`, `log` and the outcome as they happen, a
 * `heartbeat` every `heartbeatMs` listing what runs, and answers `cancel`,
 * `ping`, `health` and `status`. There is no resumption: a session that
 * drops ends, and the gateway asks about its attempts with `status` on the
 * next one. Internal; browser-safe.
 */

import type { HmacSha256 } from "../mac";
import type { RemoteNonceStore } from "../nonce";
import type { FrameMessage } from "../protocol/frame";
import type {
  HelloMessage,
  InvokeEnvelope,
  InvokeMessage,
  RemoteAttemptStatus,
  RemoteCancelledJob,
  RemoteCapacity,
  RemoteHealthCheck,
  RemoteInvokeJob,
  RemoteJobRef,
  RemoteOutcome,
  RemoteRunningAttempt,
  WelcomeMessage,
} from "../types";
import type { AttemptEvent } from "./attempt";
import type { ExecutorSession, ExecutorSessionIO } from "./types";
import { ConfigError, RemoteMessageTooLargeError } from "../../shared/errors";
import { WORKER_PROTOCOL_VERSION } from "../constants";
import {
  admitHello,
  createFrameNonce,
  HELLO_SID,
  sessionId,
} from "../protocol/frame";
import { messageFrameBytes, SessionChannel } from "../protocol/session";
import { parseRemoteMessage } from "../schemas";

/** The protocol versions a session speaks. */
const PROTOCOLS: readonly number[] = [WORKER_PROTOCOL_VERSION];

/** How long a dialler has to send `hello` once the channel opens, in ms. */
const HELLO_TIMEOUT_MS = 10_000;

/** Hears one job's start, progress and logs, for the frames that carry them. */
export interface SessionJobWatch {
  /** The attempt has started here, or `duplicate`: it joined one already running. */
  started: (duplicate: boolean) => void;
  /** A progress value or a log line the handler made. */
  event: (event: AttemptEvent) => void;
  /**
   * Sends one of a run's own messages as a `message` frame: `true` once
   * handed to the session, `false` when it has ended. Throws
   * `RemoteMessageTooLargeError` over the frame limit.
   */
  message: (data: unknown) => boolean;
}

/** What the executor gives a session: everything but the channel. */
export interface ExecutorSessionCore {
  /** The MAC implementation. */
  mac: HmacSha256;
  /** The secret's keys as UTF-8 bytes. */
  keys: readonly Uint8Array[];
  /** Where `hello` nonces are remembered for the replay window. */
  nonces: RemoteNonceStore;
  /** The fields of `welcome` that are the executor's handshake document. */
  document: () => Pick<
    WelcomeMessage,
    | "name"
    | "runtime"
    | "sdk"
    | "names"
    | "maxBatch"
    | "maxDurationMs"
    | "maxMessageBytes"
    | "features"
  >;
  /** The executor's capacity now. */
  capacity: () => RemoteCapacity;
  /** The shortest heartbeat period it sends, in ms. */
  heartbeatMs: number;
  /** Whether it is draining: no new invokes. */
  draining: () => boolean;
  /** Runs one job of an invoke to its outcome, telling `watch` as it goes. */
  runJob: (
    envelope: InvokeEnvelope,
    job: RemoteInvokeJob,
    watch: SessionJobWatch,
  ) => Promise<RemoteOutcome>;
  /** A job's refusal, with its fence: `BUSY` past the batch, say. */
  reject: (
    job: RemoteInvokeJob,
    code: "BUSY" | "DRAINING",
    retryAfterMs?: number,
  ) => RemoteOutcome;
  /** Aborts the named attempts running here. */
  cancel: (
    refs: readonly RemoteJobRef[],
    reason?: string,
  ) => RemoteCancelledJob[];
  /** Hands a run its message from the gateway; `false` when no such run runs here. */
  message: (ref: RemoteJobRef, data: unknown) => boolean;
  /** The largest frame a run's message may make, in UTF-8 bytes. */
  maxMessageBytes: number;
  /** What this executor knows of one attempt. */
  status: (ref: RemoteJobRef) => Promise<RemoteAttemptStatus>;
  /** The readiness answer: the author's checks and the capacity. */
  health: () => Promise<{
    /** Ready for work. */
    ok: boolean;
    /** Capacity now. */
    capacity: RemoteCapacity;
    /** The author's checks. */
    checks: RemoteHealthCheck[];
  }>;
  /** The author's logger, never throwing. */
  log: (
    level: "debug" | "info" | "warn" | "error",
    message: string,
    fields?: Record<string, unknown>,
  ) => void;
}

/** One live session, as the executor's registry holds it. */
export interface LiveExecutorSession extends ExecutorSession {
  /** Tells the gateway to send nothing new: `close` with `drain`. */
  drain: () => Promise<void>;
  /** Resolves once every job this session started has sent its outcome. */
  idle: () => Promise<void>;
}

/** Whether a value is an `ExecutorSessionIO` the core can use. */
function checkIo(io: ExecutorSessionIO): void {
  if (
    io === null ||
    typeof io !== "object" ||
    typeof io.send !== "function" ||
    typeof io.close !== "function" ||
    io.frames === null ||
    typeof io.frames !== "object" ||
    typeof (io.frames as AsyncIterable<Uint8Array>)[Symbol.asyncIterator] !==
      "function"
  ) {
    throw new ConfigError(
      "acceptSession() takes { capabilities, label, send, frames, close }: frames an async iterable of the gateway's frames",
    );
  }
  const encoding = io.capabilities?.encoding;
  if (encoding !== "text") {
    throw new ConfigError(
      `acceptSession(): this version carries text frames only, and the transport declares encoding ${JSON.stringify(encoding)}`,
    );
  }
}

/**
 * Runs the protocol over `io` until the channel ends. `register` is told
 * once the session is live, and `unregister` when it ends.
 */
export function acceptExecutorSession(
  core: ExecutorSessionCore,
  io: ExecutorSessionIO,
  register: (session: LiveExecutorSession) => void,
  unregister: (session: LiveExecutorSession) => void,
): ExecutorSession {
  checkIo(io);
  const label = typeof io.label === "string" ? io.label : "session";
  const channel = new SessionChannel({
    role: "e",
    keys: core.keys,
    mac: core.mac,
    send: (frame) => io.send(frame),
    ...(io.capabilities.maxFrameBytes === undefined
      ? {}
      : { maxFrameBytes: io.capabilities.maxFrameBytes }),
  });
  let settle!: (close: {
    clean: boolean;
    code?: string;
    reason?: string;
  }) => void;
  const closed = new Promise<{
    clean: boolean;
    code?: string;
    reason?: string;
  }>((resolve) => {
    settle = resolve;
  });
  let ended = false;
  let beat: ReturnType<typeof setInterval> | undefined;
  /** Attempts running for this session, by job and attempt. */
  const running = new Map<string, RemoteRunningAttempt>();
  /** The queue of each run this session carries, by job and attempt: what a `message` frame names it by. */
  const runQueues = new Map<string, RemoteJobRef["queue"]>();
  /** The largest frame a run's message may make here. */
  const messageLimit = Math.min(
    core.maxMessageBytes,
    io.capabilities.maxFrameBytes ?? core.maxMessageBytes,
  );
  /** Whether this session has been told to send nothing new. */
  let draining = false;
  /** Each job's run until its outcome is queued: what `idle()` waits for. */
  const pending = new Set<Promise<void>>();

  /** The live session, once built: what `end` unregisters. */
  let registered: LiveExecutorSession | undefined;
  const end = async (
    clean: boolean,
    code?: string,
    reason?: string,
    sendClose = true,
  ): Promise<void> => {
    if (ended) {
      return;
    }
    ended = true;
    clearInterval(beat);
    if (sendClose && channel.sid !== undefined && code !== undefined) {
      await channel.send({ op: "close", code, at: Date.now() }).catch(() => {});
    }
    await io
      .close({ ...(code === undefined ? {} : { reason: code }) })
      .catch(() => {});
    if (registered !== undefined) {
      unregister(registered);
    }
    settle({
      clean,
      ...(code === undefined ? {} : { code }),
      ...(reason === undefined ? {} : { reason }),
    });
  };

  const send = (message: FrameMessage): void => {
    if (ended) {
      return;
    }
    void channel.send(message).catch(() => {
      void end(false, undefined, "the channel refused a frame", false);
    });
  };

  const session: LiveExecutorSession = {
    label,
    closed,
    close: async (options) => {
      await end(true, options?.code ?? "DRAINING", options?.reason);
    },
    idle: async () => {
      while (pending.size > 0) {
        await Promise.allSettled([...pending]);
      }
    },
    drain: async () => {
      if (ended || draining) {
        return;
      }
      draining = true;
      await channel
        .send({ op: "close", code: "DRAINING", drain: true, at: Date.now() })
        .catch(() => {});
    },
  };
  registered = session;

  /** One invoke: each job run, its frames sent as they happen. */
  const invoke = (
    message: InvokeMessage,
    worker: HelloMessage["worker"],
  ): void => {
    const envelope = {
      ...message,
      worker: message.worker ?? worker ?? { id: "unknown", key: "unknown" },
    } as InvokeEnvelope;
    const seen = new Set<string>();
    const { maxBatch } = core.document();
    envelope.jobs.forEach((job, index) => {
      if (seen.has(job.id)) {
        return;
      }
      seen.add(job.id);
      const key = `${job.id}#${job.attempt}`;
      if (envelope.kind === "run") {
        runQueues.set(key, { ns: envelope.namespace, queue: envelope.queue });
      }
      if (draining || core.draining() || index >= maxBatch) {
        send({
          ...core.reject(
            job,
            draining || core.draining() ? "DRAINING" : "BUSY",
            0,
          ),
          at: Date.now(),
        } as FrameMessage);
        return;
      }
      let pseq = 0;
      let streamed = false;
      const watch: SessionJobWatch = {
        started: (duplicate) => {
          streamed = true;
          running.set(key, {
            job: job.id,
            attempt: job.attempt,
            since: Date.now(),
          });
          send({
            op: "accepted",
            job: job.id,
            attempt: job.attempt,
            fence: job.fence,
            ...(duplicate ? { duplicate: true } : {}),
            at: Date.now(),
          });
        },
        event: (event) => {
          send(
            event.kind === "progress"
              ? {
                  op: "progress",
                  job: job.id,
                  attempt: job.attempt,
                  pseq: ++pseq,
                  progress: event.value,
                  at: Date.now(),
                }
              : {
                  op: "log",
                  job: job.id,
                  attempt: job.attempt,
                  level: "info",
                  message: event.line,
                  at: event.at,
                },
          );
        },
        message: (data) => {
          if (ended) {
            return false;
          }
          const frame = {
            op: "message",
            run: job.id,
            attempt: job.attempt,
            data,
            at: Date.now(),
          };
          const size = messageFrameBytes(frame);
          if (size > messageLimit) {
            throw new RemoteMessageTooLargeError(size, messageLimit, {
              run: job.id,
            });
          }
          send(frame);
          return true;
        },
      };
      const run: Promise<void> = core
        .runJob(envelope, job, watch)
        .then((outcome) => {
          running.delete(key);
          runQueues.delete(key);
          // Lines already sent as frames are not sent twice.
          const { logs, ...rest } = outcome as RemoteOutcome & {
            logs?: unknown;
          };
          send({
            ...(streamed || logs === undefined ? rest : outcome),
            at: Date.now(),
          } as FrameMessage);
        })
        .catch((error: unknown) => {
          running.delete(key);
          runQueues.delete(key);
          core.log(
            "error",
            "The remote executor failed to run a session's job",
            {
              job: job.id,
              error: error instanceof Error ? error.message : String(error),
            },
          );
        })
        .finally(() => {
          pending.delete(run);
        });
      pending.add(run);
    });
  };

  void (async () => {
    const iterator = io.frames[Symbol.asyncIterator]();
    let helloTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      // The first frame is the dialler's hello, within the timeout.
      const first = await Promise.race([
        iterator.next(),
        new Promise<"timeout">((resolve) => {
          helloTimer = setTimeout(() => resolve("timeout"), HELLO_TIMEOUT_MS);
        }),
      ]);
      clearTimeout(helloTimer);
      if (first === "timeout" || first.done === true) {
        await end(false, undefined, "no hello", false);
        return;
      }
      const opened = await channel.receiveHandshake(first.value, HELLO_SID);
      const hello = opened.ok
        ? parseRemoteMessage(opened.message)
        : { ok: false as const };
      if (
        !opened.ok ||
        !hello.ok ||
        hello.value.op !== "hello" ||
        hello.value.role !== "gateway"
      ) {
        core.log("warn", "A session's hello was refused", {
          session: label,
          detail: opened.ok ? "not a gateway's hello" : opened.detail,
        });
        // Closed with the reason, as a WebSocket close carries it: the
        // gateway cannot read a frame it has no key for.
        await end(false, "SIGNATURE_INVALID", "hello refused", false);
        return;
      }
      const greeting = hello.value as HelloMessage;
      const admitted = await admitHello(greeting as unknown as FrameMessage, {
        nonces: core.nonces,
      });
      if (!admitted.ok) {
        core.log("warn", "A session's hello was refused", {
          session: label,
          code: admitted.code,
          detail: admitted.detail,
        });
        await end(false, admitted.code, admitted.detail, false);
        return;
      }
      if (!greeting.protocols.some((version) => PROTOCOLS.includes(version))) {
        await end(
          false,
          "UNSUPPORTED_PROTOCOL",
          "no protocol in common",
          false,
        );
        return;
      }
      const asked = greeting.want?.heartbeatMs ?? greeting.want?.keepaliveMs;
      const heartbeatMs = Math.max(core.heartbeatMs, asked ?? core.heartbeatMs);
      const nonce = createFrameNonce();
      const now = Date.now();
      await channel.handshake(
        {
          op: "welcome",
          v: WORKER_PROTOCOL_VERSION,
          protocol: WORKER_PROTOCOL_VERSION,
          role: "executor",
          nonce,
          ...core.document(),
          timing: {
            ...(greeting.want?.keepaliveMs === undefined
              ? {}
              : { keepaliveMs: greeting.want.keepaliveMs }),
            heartbeatMs,
          },
          capacity: core.capacity(),
          features: { ...core.document().features, session: "v1" },
          resumed: null,
          now,
          at: now,
        } satisfies WelcomeMessage as unknown as FrameMessage,
        greeting.nonce,
      );
      channel.begin(sessionId(greeting.nonce, nonce));
      register(session);
      if (core.draining()) {
        await session.drain();
      }
      beat = setInterval(() => {
        send({
          op: "heartbeat",
          running: [...running.values()],
          capacity: core.capacity(),
          at: Date.now(),
        });
      }, heartbeatMs);

      for (;;) {
        const next = await iterator.next();
        if (next.done === true) {
          break;
        }
        const receipt = await channel.receive(next.value);
        if (receipt.kind === "drop") {
          continue;
        }
        if (receipt.kind === "fatal") {
          core.log("warn", "A session ended on a bad frame", {
            session: label,
            code: receipt.code,
            detail: receipt.detail,
          });
          await end(false, receipt.code, receipt.detail);
          return;
        }
        const parsed = parseRemoteMessage(receipt.message);
        if (!parsed.ok) {
          send({
            op: "problem",
            problem: {
              type: "urn:bun-jobs:error:VALIDATION",
              title: "The message does not match its op's schema",
              status: 400,
              code: "VALIDATION",
            },
            fatal: false,
            at: Date.now(),
          } as FrameMessage);
          continue;
        }
        const message = parsed.value;
        switch (message.op) {
          case "invoke":
            invoke(message as InvokeMessage, greeting.worker);
            break;
          case "cancel":
            core.cancel(message.jobs, message.reason);
            break;
          case "message": {
            const queue = runQueues.get(`${message.run}#${message.attempt}`);
            // A message for a run this session does not carry, or one that
            // has ended, has no one to hear it.
            if (
              queue === undefined ||
              !core.message(
                { queue, job: message.run, attempt: message.attempt },
                message.data,
              )
            ) {
              core.log(
                "debug",
                "A message for a run not running here was dropped",
                {
                  session: label,
                  run: message.run,
                },
              );
            }
            break;
          }
          case "ping":
            send({
              op: "pong",
              id: message.id,
              capacity: core.capacity(),
              at: Date.now(),
            });
            break;
          case "health": {
            const health = await core.health();
            send({
              op: "health-result",
              id: message.id,
              ok: health.ok && !draining && !core.draining(),
              capacity: health.capacity,
              checks: health.checks,
              at: Date.now(),
            } as FrameMessage);
            break;
          }
          case "status":
            send({
              op: "status-result",
              jobs: await Promise.all(message.jobs.map(core.status)),
              at: Date.now(),
            } as FrameMessage);
            break;
          case "close":
            await end(true, undefined, message.code, false);
            return;
          case "problem":
            core.log("warn", "The gateway reported a problem on a session", {
              session: label,
              code: message.problem.code,
            });
            break;
          default:
            send({
              op: "problem",
              problem: {
                type: "urn:bun-jobs:error:UNSUPPORTED_OP",
                title: `An executor does not take "${message.op}"`,
                status: 400,
                code: "UNSUPPORTED_OP",
              },
              fatal: false,
              at: Date.now(),
            } as FrameMessage);
        }
      }
      await end(false, undefined, "the channel ended", false);
    } catch (error) {
      clearTimeout(helloTimer);
      await end(
        false,
        undefined,
        error instanceof Error ? error.message : String(error),
        false,
      );
    }
  })();

  return { label, closed, close: session.close };
}
