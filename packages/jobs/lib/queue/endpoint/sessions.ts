/**
 * The worker's side of the session binding: a pool of long-lived two-way
 * channels to one executor, opened through a session facet's `open()`.
 *
 * Each session begins with a signed `hello` (MAC'd under `-`) and the
 * executor's `welcome` (MAC'd under the hello's nonce); every frame after
 * is MAC'd under the session id and sequenced. An invoke's jobs are routed
 * by job id to the same callbacks a streamed HTTP answer uses, and the
 * invoke ends the way a stream does: complete, closed, cut or refused. A
 * session that hears nothing for `livenessTimeoutMs` is dropped; one the
 * executor drains takes no new invoke. Resumption is not carried yet: a
 * dropped session is lost, and what it ran is asked about on another.
 */

import type { DuplexSession, TransportClose } from "../../provider/execute";
import type { Logger } from "../../shared/logger";
import type { FrameMessage } from "../../remote/protocol/frame";
import type {
  InvokeEnvelope,
  RemoteAttemptStatus,
  RemoteCapacity,
  RemoteHealthCheck,
  RemoteJobRef,
  RemoteOutcome,
  WelcomeMessage,
} from "../../remote/types";
import type { StreamEnd, StreamJob } from "./stream";
import type { EndpointTransport } from "./transport";
import { WORKER_PROTOCOL_VERSION } from "../../remote/constants";
import { RemoteMessageTooLargeError } from "../../shared/errors";
import { nodeHmacSha256 } from "../../remote/host/mac";
import { createFrameNonce, sessionId } from "../../remote/protocol/frame";
import {
  messageFrameBytes,
  SessionChannel,
} from "../../remote/protocol/session";
import { parseRemoteMessage } from "../../remote/schemas";

/** How long the executor has to answer a `hello`, in ms. */
const WELCOME_TIMEOUT_MS = 10_000;
/** How long a `status` or `health` question waits for its answer, in ms. */
const REQUEST_TIMEOUT_MS = 5_000;
/** The largest message an executor takes when its `welcome` does not say: 1 MiB. */
const DEFAULT_MESSAGE_BYTES = 1024 * 1024;

/** How the pool is set up. */
export interface EndpointSessionsOptions {
  /** The transport whose facet opens sessions. */
  transport: EndpointTransport;
  /** The secret's keys as UTF-8 bytes: the first signs, any verifies. */
  keys: readonly Uint8Array[];
  /** How many sessions to hold open. */
  count: number;
  /** The worker, as the `hello` names it. */
  worker: {
    /** Its id. */
    id: string;
    /** Its stable key. */
    key: string;
  };
  /** How often to ping a quiet session, in ms. */
  keepaliveMs: number;
  /** How long a session may stay silent before it is dropped, in ms. */
  livenessTimeoutMs: number;
  /** How long a confirmed job may be missing from the heartbeats, in ms. */
  attemptSilenceMs: number;
  /** The worker's logger. */
  logger: Logger;
  /** Told when a session opens or is lost. */
  onChange?: () => void;
}

/** An invoke in flight on one session. */
interface Pending {
  /** Its jobs, by id. */
  jobs: Map<string, StreamJob>;
  /** The jobs still without an outcome. */
  open: Set<string>;
  /** When each confirmed job was last known to run there. */
  listed: Map<string, number>;
  /** Ends it. */
  end: (end: StreamEnd) => void;
}

/** What each close code an executor refuses a hello with means. */
const REFUSALS: Record<string, string> = {
  SIGNATURE_INVALID:
    "the two sides do not share the key, or something on the way changed it",
  SIGNATURE_TIMESTAMP: "the two clocks disagree by more than the window",
  REPLAYED: "its nonce was seen before",
  UNSUPPORTED_PROTOCOL: "the two sides speak no protocol version in common",
};

/** One open session. */
class GatewaySession {
  readonly channel: SessionChannel;
  readonly duplex: DuplexSession;
  readonly welcome: WelcomeMessage;
  /** Set once the executor said `close` with `drain`: no new invoke. */
  draining = false;
  /** Set once it has closed or dropped. */
  ended = false;
  /** Invokes in flight. */
  readonly invokes = new Set<Pending>();
  /** `health`/`ping` answers awaited, by id. */
  readonly replies = new Map<string, (message: FrameMessage) => void>();
  /** `status` answers awaited, in the order asked. */
  readonly statuses: ((message: FrameMessage) => void)[] = [];
  /** When anything last arrived. */
  heardAt = Date.now();

  constructor(
    channel: SessionChannel,
    duplex: DuplexSession,
    welcome: WelcomeMessage,
  ) {
    this.channel = channel;
    this.duplex = duplex;
    this.welcome = welcome;
  }
}

/** The pool of sessions to one executor. */
export class EndpointSessions {
  readonly #options: EndpointSessionsOptions;
  readonly #live = new Set<GatewaySession>();
  /** The live sessions in order, for {@link #pick}'s round robin. */
  #ring: GatewaySession[] = [];
  #opening: Promise<GatewaySession> | undefined;
  /** Sessions being opened in the background by {@link #fill}. */
  #filling = 0;
  #next = 0;
  #closed = false;
  #timer: ReturnType<typeof setInterval> | undefined;
  /** Sessions lost since the worker started. */
  #lost = 0;
  /** The last welcome, for the handshake's view. */
  #welcome: WelcomeMessage | undefined;

  constructor(
    /** How the pool is set up. */
    options: EndpointSessionsOptions,
  ) {
    this.#options = options;
  }

  /** How many are open, resumed and lost, for the record. */
  counts(): { open: number; resumed: number; lost: number } {
    return { open: this.#live.size, resumed: 0, lost: this.#lost };
  }

  /**
   * At least one session open, its welcome returned; the rest of `count`
   * open in the background.
   */
  async ready(signal: AbortSignal): Promise<WelcomeMessage> {
    const live = this.#pick(false);
    if (live !== undefined) {
      return live.welcome;
    }
    const session = await this.#open(signal);
    this.#fill();
    return session.welcome;
  }

  /** The executor's last welcome. */
  welcome(): WelcomeMessage | undefined {
    return this.#welcome;
  }

  /**
   * Sends an invoke on a session and routes its frames to `jobs`, ending
   * as a stream does. Without a live session one is opened first.
   */
  async invoke(
    envelope: InvokeEnvelope,
    jobs: Map<string, StreamJob>,
    signal: AbortSignal,
  ): Promise<StreamEnd> {
    let session: GatewaySession;
    try {
      session = this.#pick(true) ?? (await this.#open(signal));
    } catch (error) {
      if (signal.aborted) {
        throw signal.reason;
      }
      throw error;
    }
    const { promise, resolve } = Promise.withResolvers<StreamEnd>();
    // Each names the other: `onAbort` is assigned once `pending` exists.
    let onAbort = (): void => {};
    const pending: Pending = {
      jobs,
      open: new Set(jobs.keys()),
      listed: new Map(),
      end: (end) => {
        session.invokes.delete(pending);
        signal.removeEventListener("abort", onAbort);
        resolve(end);
      },
    };
    onAbort = (): void =>
      pending.end({ kind: "cut", reason: "the attempt was abandoned" });
    signal.addEventListener("abort", onAbort, { once: true });
    session.invokes.add(pending);
    // Sequenced as it is called: a run's messages posted from here on go out
    // after its invoke, and in the order they were posted.
    const sent = session.channel.send({
      ...envelope,
      worker: this.#options.worker,
    } as unknown as FrameMessage);
    for (const job of envelope.jobs) {
      jobs
        .get(job.id)
        ?.opened?.((data) =>
          this.#post(session, pending, job.id, job.attempt, data),
        );
    }
    try {
      await sent;
    } catch (error) {
      pending.end({
        kind: "cut",
        reason: `the session refused the invoke: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
    return await promise;
  }

  /**
   * Sends one of a run's messages on the session carrying it: `true` once
   * handed to the channel, `false` once the session or the run there has
   * ended. Throws `RemoteMessageTooLargeError` over the session's frame
   * limit.
   */
  #post(
    session: GatewaySession,
    pending: Pending,
    run: string,
    attempt: number,
    data: unknown,
  ): boolean {
    if (session.ended || !pending.open.has(run)) {
      return false;
    }
    const frame = {
      op: "message",
      run,
      attempt,
      data: data ?? null,
      at: Date.now(),
    };
    const size = messageFrameBytes(frame);
    const limit = Math.min(
      session.welcome.maxMessageBytes ?? DEFAULT_MESSAGE_BYTES,
      this.#options.transport.capabilities()?.maxFrameBytes ??
        Number.POSITIVE_INFINITY,
    );
    if (size > limit) {
      throw new RemoteMessageTooLargeError(size, limit, {
        endpoint: this.#options.transport.name(),
        run,
      });
    }
    void session.channel.send(frame).catch(() => {});
    return true;
  }

  /** Asks a session what became of `jobs`; `undefined` without an answer. */
  async status(
    jobs: readonly RemoteJobRef[],
    signal: AbortSignal,
  ): Promise<RemoteAttemptStatus[] | undefined> {
    const session = this.#pick(false);
    if (session === undefined) {
      return undefined;
    }
    const answer = await this.#ask(
      session,
      (deliver) => session.statuses.push(deliver),
      { op: "status", jobs, at: Date.now() } as unknown as FrameMessage,
      signal,
    );
    return answer === undefined
      ? undefined
      : (answer.jobs as RemoteAttemptStatus[]);
  }

  /** The executor's readiness over a session; `undefined` without an answer. */
  async health(signal: AbortSignal): Promise<
    | {
        /** Ready for work. */
        ok: boolean;
        /** Its capacity. */
        capacity?: RemoteCapacity;
        /** The author's checks. */
        checks?: RemoteHealthCheck[];
        /** The round trip, in ms. */
        rttMs: number;
      }
    | undefined
  > {
    const session = this.#pick(false);
    if (session === undefined) {
      return undefined;
    }
    const id = `hl_${crypto.randomUUID()}`;
    const started = performance.now();
    const answer = await this.#ask(
      session,
      (deliver) => session.replies.set(id, deliver),
      { op: "health", id, at: Date.now() },
      signal,
    );
    return answer === undefined
      ? undefined
      : {
          ok: answer.ok === true,
          ...(answer.capacity === undefined
            ? {}
            : { capacity: answer.capacity as RemoteCapacity }),
          ...(answer.checks === undefined
            ? {}
            : { checks: answer.checks as RemoteHealthCheck[] }),
          rttMs: Math.round(performance.now() - started),
        };
  }

  /** Tells the executor to stop `jobs`, on every live session. */
  cancel(jobs: readonly RemoteJobRef[], reason: string): void {
    for (const session of this.#live) {
      void session.channel
        .send({
          op: "cancel",
          jobs,
          reason,
          at: Date.now(),
        } as unknown as FrameMessage)
        .catch(() => {});
    }
  }

  /** Closes every session. */
  async close(): Promise<void> {
    this.#closed = true;
    clearInterval(this.#timer);
    this.#timer = undefined;
    await Promise.all(
      [...this.#live].map(async (session) => {
        await session.channel
          .send({ op: "close", code: "COMPLETE", at: Date.now() })
          .catch(() => {});
        await session.duplex.close({ code: "COMPLETE" }).catch(() => {});
      }),
    );
  }

  /**
   * A live session, round robin; `fresh` skips those draining. Walks the
   * ring in place, with no array made per invoke.
   */
  #pick(fresh: boolean): GatewaySession | undefined {
    const ring = this.#ring;
    const size = ring.length;
    for (let step = 0; step < size; step += 1) {
      this.#next = (this.#next + 1) % size;
      const session = ring[this.#next]!;
      if (!session.ended && !(fresh && session.draining)) {
        return session;
      }
    }
    return undefined;
  }

  /** Opens sessions up to `count`, in the background. */
  #fill(): void {
    const missing = this.#options.count - this.#live.size - this.#filling;
    for (let index = 0; index < missing; index += 1) {
      this.#filling += 1;
      void this.#dial(AbortSignal.timeout(WELCOME_TIMEOUT_MS * 2))
        .catch(() => {})
        .finally(() => {
          this.#filling -= 1;
        });
    }
  }

  /** Sends one question and waits for its answer. */
  async #ask(
    session: GatewaySession,
    register: (deliver: (message: FrameMessage) => void) => void,
    message: FrameMessage,
    signal: AbortSignal,
  ): Promise<FrameMessage | undefined> {
    const { promise, resolve } = Promise.withResolvers<
      FrameMessage | undefined
    >();
    register(resolve);
    const timer = setTimeout(() => resolve(undefined), REQUEST_TIMEOUT_MS);
    const onAbort = (): void => resolve(undefined);
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      await session.channel.send(message);
      return await promise;
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    }
  }

  /** Opens one session: dial, `hello`, verified `welcome`. Shared while in progress. */
  #open(signal: AbortSignal): Promise<GatewaySession> {
    this.#opening ??= this.#dial(signal).finally(() => {
      this.#opening = undefined;
    });
    return this.#opening;
  }

  async #dial(signal: AbortSignal): Promise<GatewaySession> {
    const { transport, keys } = this.#options;
    const duplex = await transport.open(signal);
    const channel = new SessionChannel({
      role: "g",
      keys,
      mac: nodeHmacSha256,
      send: duplex.send,
    });
    const iterator = duplex.frames[Symbol.asyncIterator]();
    const nonce = createFrameNonce();
    const now = Date.now();
    try {
      await channel.handshake({
        op: "hello",
        v: WORKER_PROTOCOL_VERSION,
        protocols: [WORKER_PROTOCOL_VERSION],
        role: "gateway",
        nonce,
        t: Math.floor(now / 1_000),
        worker: this.#options.worker,
        want: { keepaliveMs: this.#options.keepaliveMs },
        at: now,
      } as FrameMessage);
      let timer: ReturnType<typeof setTimeout> | undefined;
      let onAbort: (() => void) | undefined;
      const first = await Promise.race([
        iterator.next(),
        new Promise<"timeout">((resolve) => {
          timer = setTimeout(() => resolve("timeout"), WELCOME_TIMEOUT_MS);
        }),
        new Promise<never>((_resolve, reject) => {
          // The worker's own reason (a timeout, a closing worker), which the
          // attempt rethrows as given.
          onAbort = () => reject(signal.reason as Error);
          if (signal.aborted) {
            onAbort();
          } else {
            signal.addEventListener("abort", onAbort, { once: true });
          }
        }),
      ]).finally(() => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort!);
      });
      if (first === "timeout") {
        throw new SessionRefused(
          `no welcome within ${WELCOME_TIMEOUT_MS}ms`,
          false,
        );
      }
      if (first.done === true) {
        // Why it closed, when the channel says: the hello's refusal.
        const close = await Promise.race([
          duplex.closed,
          Bun.sleep(100).then(() => undefined),
        ]);
        // A WebSocket carries it as the close's reason beside a number.
        const code =
          [close?.reason, close?.code]
            .map((value) => String(value ?? ""))
            .find((value) => REFUSALS[value] !== undefined) ?? "";
        throw REFUSALS[code] === undefined
          ? new SessionRefused(
              "it closed the session before its welcome",
              false,
            )
          : new SessionRefused(
              `it refused the session's hello (${code}): ${REFUSALS[code]}`,
              true,
              code,
            );
      }
      const opened = await channel.receiveHandshake(first.value, nonce);
      if (!opened.ok) {
        throw new SessionRefused(
          `its welcome does not verify (${opened.detail}): the two sides do not share the key, or something on the way changed it`,
          true,
          "SIGNATURE_INVALID",
        );
      }
      const parsed = parseRemoteMessage(opened.message);
      if (
        !parsed.ok ||
        parsed.value.op !== "welcome" ||
        parsed.value.role !== "executor"
      ) {
        throw new SessionRefused("its welcome is not an executor's", true);
      }
      const welcome = parsed.value as WelcomeMessage;
      channel.begin(sessionId(nonce, welcome.nonce));
      const session = new GatewaySession(channel, duplex, welcome);
      this.#welcome = welcome;
      if (this.#closed) {
        await duplex.close({ code: "COMPLETE" }).catch(() => {});
        throw new SessionRefused("the worker is closing", false);
      }
      this.#live.add(session);
      this.#ring = [...this.#live];
      this.#watch(session, iterator);
      this.#arm();
      this.#options.onChange?.();
      return session;
    } catch (error) {
      await duplex.close().catch(() => {});
      throw error;
    }
  }

  /** Reads one session's frames until it ends. */
  #watch(session: GatewaySession, iterator: AsyncIterator<Uint8Array>): void {
    void (async () => {
      let end: StreamEnd = { kind: "cut", reason: "the session dropped" };
      try {
        for (;;) {
          const next = await iterator.next();
          if (next.done === true) {
            break;
          }
          session.heardAt = Date.now();
          const receipt = await session.channel.receive(next.value);
          if (receipt.kind === "drop") {
            continue;
          }
          if (receipt.kind === "fatal") {
            end = {
              kind: "refused",
              reason: `a frame on its session does not verify (${receipt.code}): ${receipt.detail}`,
            };
            await session.duplex.close({ code: receipt.code }).catch(() => {});
            break;
          }
          const parsed = parseRemoteMessage(receipt.message);
          if (!parsed.ok) {
            continue;
          }
          const stop = await this.#apply(session, parsed.value as FrameMessage);
          if (stop !== undefined) {
            end = stop;
            await session.duplex.close().catch(() => {});
            break;
          }
        }
      } catch (error) {
        end = {
          kind: "cut",
          reason: `reading it failed: ${error instanceof Error ? error.message : String(error)}`,
        };
      }
      this.#ended(session, end);
    })();
    void session.duplex.closed.then((close: TransportClose) => {
      if (!session.ended) {
        this.#ended(session, {
          kind: "cut",
          reason: `the session closed (${close.reason ?? (close.clean ? "clean" : "dropped")})`,
        });
      }
    });
  }

  /** Applies one verified message; a `StreamEnd` when the session ends with it. */
  async #apply(
    session: GatewaySession,
    message: FrameMessage,
  ): Promise<StreamEnd | undefined> {
    const job =
      typeof message.job === "string"
        ? message.job
        : message.op === "message" && typeof message.run === "string"
          ? message.run
          : undefined;
    const find = (): [Pending, StreamJob] | undefined => {
      if (job === undefined) {
        return undefined;
      }
      for (const pending of session.invokes) {
        const found = pending.jobs.get(job);
        if (found !== undefined && pending.open.has(job)) {
          return [pending, found];
        }
      }
      return undefined;
    };
    switch (message.op) {
      case "accepted": {
        const hit = find();
        if (hit !== undefined && message.fence === hit[1].fence) {
          hit[0].listed.set(job!, Date.now());
          hit[1].accepted(message as never);
        }
        return undefined;
      }
      case "progress": {
        await find()?.[1].progress(message as never);
        return undefined;
      }
      case "log": {
        await find()?.[1].log(message as never);
        return undefined;
      }
      case "message": {
        find()?.[1].message?.(message.data);
        return undefined;
      }
      case "result":
      case "fail":
      case "rejected": {
        const hit = find();
        if (
          hit !== undefined &&
          (message.fence === undefined || message.fence === hit[1].fence)
        ) {
          const [pending, target] = hit;
          pending.open.delete(job!);
          pending.listed.delete(job!);
          target.outcome(message as unknown as RemoteOutcome);
          if (pending.open.size === 0) {
            pending.end({ kind: "complete" });
          }
        }
        return undefined;
      }
      case "heartbeat": {
        const now = Date.now();
        const running = message.running as { job: string }[];
        for (const pending of session.invokes) {
          for (const entry of running) {
            if (pending.listed.has(entry.job)) {
              pending.listed.set(entry.job, now);
            }
          }
          for (const [id, at] of pending.listed) {
            if (now - at >= this.#options.attemptSilenceMs) {
              pending.listed.delete(id);
              pending.jobs.get(id)?.silent?.();
            }
          }
        }
        return undefined;
      }
      case "pong":
      case "health-result": {
        const id = String(message.id);
        const deliver = session.replies.get(id);
        session.replies.delete(id);
        deliver?.(message);
        return undefined;
      }
      case "status-result": {
        session.statuses.shift()?.(message);
        return undefined;
      }
      case "close": {
        if (message.drain === true) {
          session.draining = true;
          return undefined;
        }
        return {
          kind: "closed",
          code: String(message.code),
          ...(typeof message.retryAfterMs === "number"
            ? { retryAfterMs: message.retryAfterMs }
            : {}),
        };
      }
      default:
        return undefined;
    }
  }

  /** A session is gone: its invokes end with `end`, and it is counted lost. */
  #ended(session: GatewaySession, end: StreamEnd): void {
    if (session.ended) {
      return;
    }
    session.ended = true;
    this.#live.delete(session);
    this.#ring = [...this.#live];
    if (!this.#closed && end.kind !== "closed") {
      this.#lost += 1;
    }
    for (const pending of [...session.invokes]) {
      pending.end(end);
    }
    for (const deliver of session.replies.values()) {
      deliver(undefined as never);
    }
    session.replies.clear();
    for (const deliver of session.statuses.splice(0)) {
      deliver(undefined as never);
    }
    this.#options.onChange?.();
    if (end.kind === "cut" && !this.#closed) {
      this.#options.logger.warn(
        `A session to the remote executor at ${this.#options.transport.name()} was lost: ${end.reason}`,
        { endpoint: this.#options.transport.name() },
      );
    }
  }

  /** Starts the keepalive and liveness clock, once. */
  #arm(): void {
    if (this.#timer !== undefined) {
      return;
    }
    const { keepaliveMs, livenessTimeoutMs } = this.#options;
    this.#timer = setInterval(
      () => {
        const now = Date.now();
        for (const session of this.#live) {
          const quiet = now - session.heardAt;
          if (quiet >= livenessTimeoutMs) {
            void session.duplex
              .close({
                code: "LIVENESS",
                reason: "no frame within the liveness timeout",
              })
              .catch(() => {});
            this.#ended(session, {
              kind: "cut",
              reason: `nothing arrived on it for ${livenessTimeoutMs}ms, though the executor sends a heartbeat more often`,
            });
          } else if (quiet >= keepaliveMs) {
            void session.channel
              .send({ op: "ping", id: `p_${crypto.randomUUID()}`, at: now })
              .catch(() => {});
          }
        }
      },
      Math.max(250, Math.floor(keepaliveMs / 2)),
    );
    this.#timer.unref?.();
  }
}

/** A session that could not be opened. `refused`: the key, or the path, is wrong. */
export class SessionRefused extends Error {
  /** Whether it says the two sides do not agree (the breaker opens). */
  readonly refused: boolean;
  /** The executor's code for the refusal, when it gave one. */
  readonly code: string | undefined;

  constructor(
    /** What happened. */
    message: string,
    /** Whether it is a refusal rather than a failure to connect. */
    refused: boolean,
    /** The executor's code, when it gave one. */
    code?: string,
  ) {
    super(message);
    this.name = "SessionRefused";
    this.refused = refused;
    this.code = code;
  }
}
