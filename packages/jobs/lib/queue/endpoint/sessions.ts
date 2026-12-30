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
 * executor drains takes no new invoke.
 *
 * A dropped session is resumed when the facet's channel is resumable and
 * the executor advertises `resume`: it stops taking invokes, and new
 * channels are tried with backoff for `resumeWindowMs`, each opening with a
 * `hello` that names the session and the last frame delivered. A `welcome`
 * that resumes it attaches the session's channel, which sends again what
 * the executor had not received, and its invokes carry on. One that does
 * not (`resumed: null`) is a new session: the old one's invokes end cut,
 * and the worker asks about their attempts with `status`, as it does when
 * the window passes.
 *
 * Reversed (a target that listens), the executors dial in instead: the
 * registry (`listener.ts`) verifies each executor's `hello` and hands the
 * session to {@link EndpointSessions.arrive}, which answers its `welcome`.
 * Nothing is opened from this side; an invoke with no session waits for one
 * to arrive. A dropped session waits `resumeWindowMs` for its executor to
 * come back with a `hello` that resumes it. The pool also keeps each
 * executor's capacity, which the worker's claim gate reads.
 */

import type { DuplexSession, TransportClose } from "../../provider/execute";
import type { Logger } from "../../shared/logger";
import type { FrameOp } from "../../remote/protocol/frame";
import type {
  HelloMessage,
  InvokeEnvelope,
  RemoteAttemptStatus,
  RemoteCapacity,
  RemoteHealthCheck,
  RemoteJobRef,
  RemoteMessage,
  WelcomeMessage,
} from "../../remote/types";
import type { StreamEnd, StreamJob } from "./stream";
import type { EndpointTransport } from "./transport";
import { readError } from "@bunnery/contract";
import { WORKER_PROTOCOL_VERSION } from "../../remote/constants";
import { RemoteMessageTooLargeError } from "../../shared/errors";
import { nodeAesGcm } from "../../remote/host/aead";
import { nodeHmacSha256 } from "../../remote/host/mac";
import { datagramLinkOf } from "../../remote/protocol/datagram";
import { createFrameNonce, sessionId } from "../../remote/protocol/frame";
import {
  messageFrameBytes,
  SESSION_ACK_DELAY_MS,
  SessionChannel,
} from "../../remote/protocol/session";
import { parseRemoteMessage } from "../../remote/schemas";

/** How long the executor has to answer a `hello`, in ms. */
const WELCOME_TIMEOUT_MS = 10_000;
/** How long a `status` or `health` question waits for its answer, in ms. */
const REQUEST_TIMEOUT_MS = 5_000;
/** The largest message an executor takes when its `welcome` does not say: 1 MiB. */
const DEFAULT_MESSAGE_BYTES = 1024 * 1024;
/** The first wait before a resume is tried again, in ms; it doubles each time. */
const RESUME_BACKOFF_MS = 250;
/** The longest wait between two resume tries, in ms. */
const RESUME_BACKOFF_CAP_MS = 5_000;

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
  /** How long a dropped session is tried for resumption, in ms. */
  resumeWindowMs: number;
  /** The worker's logger. */
  logger: Logger;
  /** Told when a session opens or is lost. */
  onChange?: () => void;
  /**
   * `true` when the executors dial in (a target that listens): nothing is
   * opened from this side, and sessions arrive through {@link EndpointSessions.arrive}.
   */
  reverse?: boolean;
  /** Told whenever the executors' free capacity may have risen. */
  onCapacity?: () => void;
}

/** A verified `hello` from an executor that dialled in, with its channel. */
export interface ReverseArrival {
  /** The channel it arrived on. */
  duplex: DuplexSession;
  /** Its frames, the `hello` already read. */
  frames: AsyncIterator<Uint8Array>;
  /** Its `hello`, verified, admitted and parsed. */
  hello: HelloMessage;
  /** Its handshake document, as a forward `welcome` would carry it. */
  document: WelcomeMessage;
  /** This worker's own direct address, sent as `welcome.resumeAt`, when configured. */
  resumeAt?: string;
  /** Which of the worker's keys verified the `hello`: the one the session signs and seals with. Default the first. */
  keyIndex?: number;
}

/** Thrown to an invoke, a status or a handshake that waited for an executor to dial in, and none did. */
export class NoExecutorConnected extends Error {
  constructor(
    /** What it waited for. */
    message: string,
  ) {
    super(message);
    this.name = "NoExecutorConnected";
  }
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
  UNSUPPORTED_OP:
    "it does not serve sessions over this binding (an executor without the sse-session feature answers the open as an ordinary request)",
};

/** One open session. */
class GatewaySession {
  readonly channel: SessionChannel;
  /** The channel it runs over now: a resume replaces it. */
  duplex: DuplexSession;
  welcome: WelcomeMessage;
  /** Set once the executor said `close` with `drain`: no new invoke. */
  draining = false;
  /** Set once it has closed, or dropped beyond resuming. */
  ended = false;
  /** Set while its channel is down and a resume is being tried: no new invoke. */
  resuming = false;
  /**
   * The resumes since the session last made progress: when the run began,
   * how many tries it has had, and the frames both ways at its last resume.
   * A channel that drops again before anything new crosses it continues the
   * run, so a frame that kills every channel it is sent on is retried
   * within one window, with backoff, and not forever.
   */
  streak: { since: number; tries: number; crossed: number } | undefined;
  /** Invokes in flight. */
  readonly invokes = new Set<Pending>();
  /** `health`/`ping` answers awaited, by id. */
  readonly replies = new Map<
    string,
    (message: RemoteMessage | undefined) => void
  >();
  /** `status` answers awaited, in the order asked. */
  readonly statuses: ((message: RemoteMessage | undefined) => void)[] = [];
  /** When anything last arrived. */
  heardAt = Date.now();
  /**
   * The executor process it reaches, so the capacity of several sessions to
   * one executor counts once: an executor's own id when it dialled in, else
   * one of the session's own.
   */
  readonly executor: string;
  /**
   * The executor's last word on its capacity, with this worker's attempts
   * open on it at that moment: the rest of `inFlight` is other workers'.
   */
  report: { capacity: RemoteCapacity; ours: number; at: number };
  /** Reversed: the timer that gives up waiting for the executor to resume it. */
  expiry: ReturnType<typeof setTimeout> | undefined;

  constructor(
    channel: SessionChannel,
    duplex: DuplexSession,
    welcome: WelcomeMessage,
    executor: string = crypto.randomUUID(),
  ) {
    this.channel = channel;
    this.duplex = duplex;
    this.welcome = welcome;
    this.executor = executor;
    this.report = { capacity: welcome.capacity, ours: 0, at: Date.now() };
  }

  /** This worker's attempts open on it now. */
  ours(): number {
    let open = 0;
    for (const pending of this.invokes) {
      open += pending.open.size;
    }
    return open;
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
  /** Sessions resumed since the worker started. */
  #resumed = 0;
  /** The session each channel carries, for the channel's outbox hook. */
  readonly #owners = new WeakMap<SessionChannel, GatewaySession>();
  /** Aborted by {@link close}: stops resume tries and their waits. */
  readonly #closing = new AbortController();
  /** The last welcome, for the handshake's view. */
  #welcome: WelcomeMessage | undefined;
  /** Reversed: invokes and handshakes waiting for an executor to dial in. */
  readonly #arrivals = new Set<(session: GatewaySession | undefined) => void>();

  constructor(
    /** How the pool is set up. */
    options: EndpointSessionsOptions,
  ) {
    this.#options = options;
  }

  /** How many are open, resumed and lost, for the record. */
  counts(): { open: number; resumed: number; lost: number } {
    let open = 0;
    for (const session of this.#live) {
      if (!session.resuming) {
        open += 1;
      }
    }
    return { open, resumed: this.#resumed, lost: this.#lost };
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
    });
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
  #post<TData>(
    session: GatewaySession,
    pending: Pending,
    run: string,
    attempt: number,
    data: TData,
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

  /**
   * Asks a session what became of `jobs`, opening one when none is live;
   * `undefined` without an answer.
   */
  async status(
    jobs: readonly RemoteJobRef[],
    signal: AbortSignal,
  ): Promise<RemoteAttemptStatus[] | undefined> {
    const session =
      this.#pick(false) ??
      (this.#closed
        ? undefined
        : await this.#open(signal).catch(() => undefined));
    if (session === undefined) {
      return undefined;
    }
    const answer = await this.#ask(
      session,
      (deliver) => session.statuses.push(deliver),
      { op: "status", jobs, at: Date.now() },
      signal,
    );
    const read = answer === undefined ? undefined : parseRemoteMessage(answer);
    return read?.ok === true && read.value.op === "status-result"
      ? read.value.jobs
      : undefined;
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
    if (answer === undefined) {
      return undefined;
    }
    // An answer the schema refuses still reports a session that is not
    // ready, as one with `ok` missing did.
    const read = parseRemoteMessage(answer);
    const health =
      read.ok && read.value.op === "health-result" ? read.value : undefined;
    return {
      ok: health?.ok === true,
      ...(health?.capacity === undefined ? {} : { capacity: health.capacity }),
      ...(health?.checks === undefined ? {} : { checks: health.checks }),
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
        })
        .catch(() => {});
    }
  }

  /** Closes every session. */
  async close(): Promise<void> {
    this.#closed = true;
    this.#closing.abort();
    clearInterval(this.#timer);
    this.#timer = undefined;
    for (const done of [...this.#arrivals]) {
      done(undefined);
    }
    await Promise.all(
      [...this.#live].map(async (session) => {
        if (session.resuming) {
          this.#ended(session, {
            kind: "cut",
            reason: "the worker is closing",
          });
          return;
        }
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
      if (!session.ended && !session.resuming && !(fresh && session.draining)) {
        return session;
      }
    }
    return undefined;
  }

  /** Opens sessions up to `count`, in the background. */
  #fill(): void {
    if (this.#options.reverse === true) {
      return;
    }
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
  async #ask<TMessage extends FrameOp>(
    session: GatewaySession,
    register: (deliver: (message: RemoteMessage | undefined) => void) => void,
    message: TMessage,
    signal: AbortSignal,
  ): Promise<RemoteMessage | undefined> {
    const { promise, resolve } = Promise.withResolvers<
      RemoteMessage | undefined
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

  /**
   * Opens one session: dial, `hello`, verified `welcome`. Shared while in
   * progress. Reversed, waits for an executor to dial in instead.
   */
  #open(signal: AbortSignal): Promise<GatewaySession> {
    if (this.#options.reverse === true) {
      return this.#arrival(signal);
    }
    this.#opening ??= this.#dial(signal).finally(() => {
      this.#opening = undefined;
    });
    return this.#opening;
  }

  /** Reversed: the next live session, once one arrives or resumes; rejects on `signal`. */
  #arrival(signal: AbortSignal): Promise<GatewaySession> {
    const live = this.#pick(true);
    if (live !== undefined) {
      return Promise.resolve(live);
    }
    return new Promise((resolve, reject) => {
      // Set below: `done` and the abort listener refer to each other.
      let onAbort = (): void => {};
      const done = (session: GatewaySession | undefined): void => {
        this.#arrivals.delete(done);
        signal.removeEventListener("abort", onAbort);
        if (session === undefined) {
          reject(
            new NoExecutorConnected(
              this.#closed
                ? "the worker is closing"
                : "no executor is connected to this worker",
            ),
          );
        } else {
          resolve(session);
        }
      };
      onAbort = (): void => done(undefined);
      if (this.#closed || signal.aborted) {
        onAbort();
        return;
      }
      this.#arrivals.add(done);
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  /** Hands a session that can take invokes to those waiting for one. */
  #arrived(session: GatewaySession): void {
    for (const done of [...this.#arrivals]) {
      done(session);
    }
    this.#options.onCapacity?.();
  }

  /**
   * Reversed: a verified `hello` from an executor that dialled in. Resumes
   * the session it names, when this worker still holds it and the executor
   * is the same; otherwise begins a new one. Answers the `welcome` either
   * way.
   */
  async arrive(arrival: ReverseArrival): Promise<void> {
    const { duplex, frames, hello, document } = arrival;
    if (this.#closed) {
      await duplex.close({ code: "DRAINING" }).catch(() => {});
      return;
    }
    const capabilities = this.#options.transport.capabilities();
    const binary = capabilities?.encoding === "binary";
    if (hello.seal === true && !binary) {
      // Text frames have no sealed form: the executor would expect what
      // this side cannot give.
      await duplex
        .close({ code: "VALIDATION", reason: "seal asked on text frames" })
        .catch(() => {});
      return;
    }
    // Sealed when the executor asks, or when this side cannot vouch for the
    // channel: a binary transport not declared confidential. The executor
    // decides the same way for its side.
    const seal =
      binary && (hello.seal === true || capabilities?.confidential !== true);
    const asked = hello.resume ?? undefined;
    const resetToken = datagramLinkOf(duplex)?.resetToken;
    const held =
      asked === undefined
        ? undefined
        : [...this.#live].find(
            (session) =>
              !session.ended &&
              session.channel.sid === asked.sid &&
              session.executor === (hello.executor ?? "") &&
              // A resume never changes whether frames are sealed.
              session.channel.sealed === seal &&
              session.channel.canAttach(asked.received),
          );
    const now = Date.now();
    const welcome = (nonce: string, resumed: WelcomeMessage["resumed"]) =>
      ({
        op: "welcome",
        v: WORKER_PROTOCOL_VERSION,
        protocol: WORKER_PROTOCOL_VERSION,
        role: "gateway",
        nonce,
        // The executor's document has these; a gateway runs no job, and
        // fills them only because a welcome always carries them.
        names: [],
        maxBatch: 1,
        maxDurationMs: 1,
        capacity: { inFlight: 0, max: 0 },
        ...(this.#options.transport.capabilities()?.maxFrameBytes === undefined
          ? {}
          : {
              maxMessageBytes:
                this.#options.transport.capabilities()!.maxFrameBytes,
            }),
        timing: { keepaliveMs: this.#options.keepaliveMs },
        features: { resume: "1" },
        resumed,
        ...(seal ? { seal: true } : {}),
        ...(arrival.resumeAt === undefined
          ? {}
          : { resumeAt: arrival.resumeAt }),
        // A datagram channel's stateless-reset token, which the executor
        // trusts once this welcome verifies.
        ...(resetToken === undefined ? {} : { resetToken }),
        now,
        at: now,
      }) satisfies WelcomeMessage;
    if (held !== undefined && asked !== undefined) {
      if (!held.resuming) {
        // The executor came back before this side saw its channel drop:
        // the old channel is superseded.
        const previous = held.duplex;
        held.resuming = true;
        held.channel.detach();
        void previous
          .close({
            code: "SUPERSEDED",
            reason: "superseded by a resumed channel",
          })
          .catch(() => {});
      }
      clearTimeout(held.expiry);
      held.expiry = undefined;
      // A datagram session moves to the link of the connection resuming it.
      const link = datagramLinkOf(duplex);
      if (link !== undefined) {
        held.channel.relink(link);
      }
      held.channel.attach(duplex.send, asked.received, {
        message: welcome(createFrameNonce(), {
          sid: asked.sid,
          received: held.channel.delivered,
        }),
        sid: hello.nonce,
      });
      held.duplex = duplex;
      held.welcome = document;
      held.report = {
        capacity: document.capacity,
        ours: held.ours(),
        at: now,
      };
      held.heardAt = now;
      held.resuming = false;
      this.#welcome = document;
      this.#resumed += 1;
      this.#ring = [...this.#live];
      this.#watch(held, duplex, frames);
      this.#options.onChange?.();
      this.#arrived(held);
      this.#options.logger.debug(
        `A session from a remote executor was resumed on ${this.#options.transport.name()}`,
        { endpoint: this.#options.transport.name() },
      );
      return;
    }
    const channel = this.#channel(duplex);
    // Signed, and sealed, with the key the executor's hello verified with,
    // which is the one it holds.
    channel.useKey(arrival.keyIndex ?? 0);
    const nonce = createFrameNonce();
    try {
      await channel.handshake(welcome(nonce, null), hello.nonce);
    } catch {
      await duplex.close().catch(() => {});
      return;
    }
    // The dialler's nonce comes first: here, the executor's.
    await channel.begin(sessionId(hello.nonce, nonce), seal);
    this.#welcome = document;
    // Without an id, the session is its own executor, for capacity.
    const session = new GatewaySession(
      channel,
      duplex,
      document,
      hello.executor ?? `s_${nonce}`,
    );
    this.#owners.set(channel, session);
    this.#adopt(session, frames);
    this.#arrived(session);
  }

  /**
   * How many more attempts the executors can take now: for each executor,
   * its `max` less the attempts other workers run there (its last report's
   * `inFlight` beyond this worker's own at that moment) and this worker's
   * own open there now. A draining or refusing executor, or one whose
   * sessions are all down, offers none.
   */
  free(): number {
    const executors = new Map<
      string,
      { report: GatewaySession["report"]; ours: number; usable: boolean }
    >();
    for (const session of this.#live) {
      const usable = !session.ended && !session.resuming && !session.draining;
      const entry = executors.get(session.executor);
      if (entry === undefined) {
        executors.set(session.executor, {
          report: session.report,
          ours: session.ours(),
          usable,
        });
        continue;
      }
      entry.ours += session.ours();
      entry.usable ||= usable;
      if (session.report.at > entry.report.at) {
        entry.report = session.report;
      }
    }
    let free = 0;
    for (const { report, ours, usable } of executors.values()) {
      const { capacity } = report;
      if (!usable || capacity.accepting === false) {
        continue;
      }
      const others = Math.max(0, capacity.inFlight - report.ours);
      free += Math.max(0, capacity.max - others - ours);
    }
    return free;
  }

  /** How many of this worker's attempts are open on a session now. */
  placed(): number {
    let placed = 0;
    for (const session of this.#live) {
      placed += session.ours();
    }
    return placed;
  }

  async #dial(signal: AbortSignal): Promise<GatewaySession> {
    const duplex = await this.#options.transport.open(signal);
    try {
      const shaken = await this.#handshake(duplex, signal, undefined);
      const session = this.#begin(duplex, shaken);
      if (this.#closed) {
        await duplex.close({ code: "COMPLETE" }).catch(() => {});
        throw new SessionRefused("the worker is closing", false);
      }
      this.#adopt(session, shaken.frames);
      return session;
    } catch (error) {
      await duplex.close().catch(() => {});
      throw error;
    }
  }

  /** A new session over `duplex`, from a handshake that did not resume one. */
  #begin(
    duplex: DuplexSession,
    shaken: {
      channel: SessionChannel;
      nonce: string;
      welcome: WelcomeMessage;
    },
  ): GatewaySession {
    this.#welcome = shaken.welcome;
    const session = new GatewaySession(shaken.channel, duplex, shaken.welcome);
    this.#owners.set(shaken.channel, session);
    return session;
  }

  /** Puts a new session in the pool and starts reading it. */
  #adopt(session: GatewaySession, frames: AsyncIterator<Uint8Array>): void {
    this.#live.add(session);
    this.#ring = [...this.#live];
    this.#watch(session, session.duplex, frames);
    this.#arm();
    this.#options.onChange?.();
  }

  /**
   * Sends `hello` on `duplex` (naming `resume`'s session, when given) and
   * reads the verified `welcome`. The channel returned carries a new
   * session; a resumed one goes on with its own.
   */
  async #handshake(
    duplex: DuplexSession,
    signal: AbortSignal,
    resume: GatewaySession | undefined,
  ): Promise<{
    channel: SessionChannel;
    nonce: string;
    welcome: WelcomeMessage;
    frames: AsyncIterator<Uint8Array>;
  }> {
    const capabilities = this.#options.transport.capabilities();
    const binary = capabilities?.encoding === "binary";
    // A binary channel the transport cannot vouch for is sealed; text frames
    // have no sealed form, and travel only over TLS or loopback. A resumed
    // session keeps the seal it began with.
    const seal =
      resume === undefined
        ? binary && capabilities?.confidential !== true
        : resume.channel.sealed;
    const channel = this.#channel(duplex);
    const iterator = duplex.frames[Symbol.asyncIterator]();
    const nonce = createFrameNonce();
    const now = Date.now();
    await channel.handshake({
      op: "hello",
      v: WORKER_PROTOCOL_VERSION,
      protocols: [WORKER_PROTOCOL_VERSION],
      role: "gateway",
      nonce,
      t: Math.floor(now / 1_000),
      worker: this.#options.worker,
      want: {
        keepaliveMs: this.#options.keepaliveMs,
        ackDelayMs: SESSION_ACK_DELAY_MS,
      },
      ...(seal ? { seal: true } : {}),
      ...(resume === undefined
        ? {}
        : {
            resume: {
              sid: resume.channel.sid!,
              received: resume.channel.delivered,
            },
          }),
      at: now,
    });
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
        onAbort = () => reject(readError(signal.reason));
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
        ? new SessionRefused("it closed the session before its welcome", false)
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
    if (parsed.ok && parsed.value.op === "close") {
      // A binary channel's refusal, MAC'd in the welcome's place: a stream
      // binding has no close reason of its own to carry the code.
      const { code } = parsed.value;
      throw new SessionRefused(
        REFUSALS[code] === undefined
          ? `it refused the session's hello (${code})`
          : `it refused the session's hello (${code}): ${REFUSALS[code]}`,
        true,
        code,
      );
    }
    if (
      !parsed.ok ||
      parsed.value.op !== "welcome" ||
      parsed.value.role !== "executor"
    ) {
      throw new SessionRefused("its welcome is not an executor's", true);
    }
    const welcome = parsed.value;
    const sealed = welcome.seal === true;
    if (sealed !== seal && (seal || !binary)) {
      // Asked to seal and refused, or a seal on text frames: the welcome
      // is authentic, so this is the executor's choice, not tampering.
      throw new SessionRefused(
        seal
          ? "it would not seal the session, and the path to it is not confidential"
          : "it asked to seal text frames, which have no sealed form",
        true,
        "VALIDATION",
      );
    }
    if (
      resume !== undefined &&
      welcome.resumed !== undefined &&
      welcome.resumed !== null &&
      sealed !== seal
    ) {
      // A resume must not change whether frames are sealed.
      throw new SessionRefused(
        "it resumed the session sealed differently from how it began",
        true,
        "VALIDATION",
      );
    }
    // The new session's id and keys. A resumed session goes on with its own
    // channel, and this one is dropped.
    await channel.begin(sessionId(nonce, welcome.nonce), sealed);
    if (welcome.resetToken !== undefined) {
      // Verified with the welcome: a RESET carrying it ends this channel.
      datagramLinkOf(duplex)?.expectReset?.(
        Uint8Array.fromBase64(welcome.resetToken, { alphabet: "base64url" }),
      );
    }
    return { channel, nonce, welcome, frames: iterator };
  }

  /**
   * A gateway-side channel over `duplex`, in the transport's encoding, whose
   * full outbox ends a session being resumed.
   */
  #channel(duplex: DuplexSession): SessionChannel {
    const capabilities = this.#options.transport.capabilities();
    const link = datagramLinkOf(duplex);
    const channel: SessionChannel = new SessionChannel({
      role: "g",
      keys: this.#options.keys,
      mac: nodeHmacSha256,
      encoding: capabilities?.encoding === "binary" ? "binary" : "text",
      aesGcm: nodeAesGcm,
      ...(capabilities === undefined
        ? {}
        : { maxFrameBytes: capabilities.maxFrameBytes }),
      send: duplex.send,
      ...(link === undefined ? {} : { datagram: link }),
      onFull: () => {
        // A session that fills its outbox while its channel is down cannot
        // be resumed without losing frames.
        const session = this.#owners.get(channel);
        if (session?.resuming === true) {
          this.#ended(session, {
            kind: "cut",
            reason: "its outbox filled while the session was being resumed",
          });
        }
      },
    });
    return channel;
  }

  /** Whether a dropped session can be resumed: both sides and the channel can. */
  #canResume(session: GatewaySession): boolean {
    return (
      !this.#closed &&
      session.channel.sid !== undefined &&
      session.welcome.features?.resume !== undefined &&
      this.#options.transport.capabilities()?.resumable === true
    );
  }

  /**
   * The channel `duplex` of `session` is gone. Resumed when it can be;
   * otherwise the session ends with `end`.
   */
  #dropped(
    session: GatewaySession,
    duplex: DuplexSession,
    end: StreamEnd,
  ): void {
    if (session.ended || session.resuming || session.duplex !== duplex) {
      return;
    }
    if (end.kind !== "cut" || !this.#canResume(session)) {
      this.#ended(session, end);
      return;
    }
    session.resuming = true;
    session.channel.detach();
    this.#ring = [...this.#live];
    this.#options.onChange?.();
    if (this.#options.reverse === true) {
      // The executor dials: wait for it to come back and resume.
      const { resumeWindowMs } = this.#options;
      session.expiry = setTimeout(() => {
        this.#ended(session, {
          kind: "cut",
          reason: `${end.reason}, and its executor did not resume it within ${resumeWindowMs}ms`,
        });
      }, resumeWindowMs);
      session.expiry.unref?.();
      return;
    }
    void this.#resume(session, end.reason);
  }

  /** Tries new channels for `session` until one resumes it, or the window passes. */
  async #resume(session: GatewaySession, why: string): Promise<void> {
    const { transport, resumeWindowMs, logger } = this.#options;
    // Frames crossed both ways: unchanged since the last resume means the
    // new channel carried nothing before it dropped too.
    const crossed = session.channel.acknowledged + session.channel.delivered;
    const streak =
      session.streak !== undefined && session.streak.crossed === crossed
        ? session.streak
        : { since: Date.now(), tries: 0, crossed };
    const deadline = streak.since + resumeWindowMs;
    let last = why;
    for (let tries = streak.tries; ; tries += 1) {
      if (session.ended || this.#closed) {
        return;
      }
      const left = deadline - Date.now();
      if (left <= 0) {
        break;
      }
      if (tries > 0) {
        const cap = Math.min(
          RESUME_BACKOFF_CAP_MS,
          RESUME_BACKOFF_MS * 2 ** Math.min(tries - 1, 16),
        );
        await sleepUnless(
          Math.min(left, Math.random() * cap),
          this.#closing.signal,
        );
        if (session.ended || this.#closed) {
          return;
        }
      }
      const signal = AbortSignal.any([
        this.#closing.signal,
        AbortSignal.timeout(
          Math.max(1, Math.min(WELCOME_TIMEOUT_MS, deadline - Date.now())),
        ),
      ]);
      let duplex: DuplexSession;
      try {
        duplex = await (session.duplex.reconnect?.() ?? transport.open(signal));
      } catch (error) {
        last = error instanceof Error ? error.message : String(error);
        continue;
      }
      try {
        const shaken = await this.#handshake(duplex, signal, session);
        if (session.ended || this.#closed) {
          await duplex.close({ code: "COMPLETE" }).catch(() => {});
          return;
        }
        const resumed = shaken.welcome.resumed;
        if (
          resumed !== undefined &&
          resumed !== null &&
          resumed.sid === session.channel.sid &&
          session.channel.canAttach(resumed.received)
        ) {
          const link = datagramLinkOf(duplex);
          if (link !== undefined) {
            session.channel.relink(link);
          }
          session.channel.attach(duplex.send, resumed.received);
          session.streak = {
            since: streak.since,
            tries: tries + 1,
            crossed: session.channel.acknowledged + session.channel.delivered,
          };
          session.duplex = duplex;
          session.welcome = shaken.welcome;
          session.heardAt = Date.now();
          session.resuming = false;
          this.#welcome = shaken.welcome;
          this.#resumed += 1;
          this.#ring = [...this.#live];
          this.#watch(session, duplex, shaken.frames);
          this.#options.onChange?.();
          logger.debug(
            `A session to the remote executor at ${transport.name()} was resumed`,
            { endpoint: transport.name(), tries: tries + 1 },
          );
          return;
        }
        // The executor no longer has it: this channel is a new session, and
        // the old one's attempts are asked about on it.
        const fresh = this.#begin(duplex, shaken);
        this.#adopt(fresh, shaken.frames);
        this.#ended(session, {
          kind: "cut",
          reason: `${why}, and the executor could not resume the session`,
        });
        return;
      } catch (error) {
        await duplex.close().catch(() => {});
        if (error instanceof SessionRefused && error.refused) {
          this.#ended(session, { kind: "refused", reason: error.message });
          return;
        }
        last = error instanceof Error ? error.message : String(error);
      }
    }
    this.#ended(session, {
      kind: "cut",
      reason: `${why}, and it could not be resumed within ${resumeWindowMs}ms (${last})`,
    });
  }

  /** Reads one channel's frames for `session` until it ends, or a resume replaces it. */
  #watch(
    session: GatewaySession,
    duplex: DuplexSession,
    iterator: AsyncIterator<Uint8Array>,
  ): void {
    void (async () => {
      let end: StreamEnd = { kind: "cut", reason: "the session dropped" };
      try {
        for (;;) {
          const next = await iterator.next();
          if (session.duplex !== duplex || session.ended) {
            return;
          }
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
            await duplex.close({ code: receipt.code }).catch(() => {});
            break;
          }
          // A datagram that completes held fragments carries several.
          const messages =
            receipt.kind === "messages" ? receipt.messages : [receipt.message];
          let stop: StreamEnd | undefined;
          for (const received of messages) {
            const parsed = parseRemoteMessage(received);
            if (!parsed.ok) {
              continue;
            }
            stop = await this.#apply(session, parsed.value);
            if (stop !== undefined) {
              break;
            }
          }
          if (stop !== undefined) {
            end = stop;
            await duplex.close().catch(() => {});
            break;
          }
        }
      } catch (error) {
        end = {
          kind: "cut",
          reason: `reading it failed: ${error instanceof Error ? error.message : String(error)}`,
        };
      }
      this.#dropped(session, duplex, end);
    })();
    void duplex.closed.then((close: TransportClose) => {
      this.#dropped(session, duplex, {
        kind: "cut",
        reason: `the session closed (${close.reason ?? (close.clean ? "clean" : "dropped")})`,
      });
    });
  }

  /** Applies one verified message; a `StreamEnd` when the session ends with it. */
  async #apply(
    session: GatewaySession,
    message: RemoteMessage,
  ): Promise<StreamEnd | undefined> {
    const job =
      "job" in message && typeof message.job === "string"
        ? message.job
        : message.op === "message"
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
          hit[1].accepted(message);
        }
        return undefined;
      }
      case "progress": {
        await find()?.[1].progress(message);
        return undefined;
      }
      case "log": {
        await find()?.[1].log(message);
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
          target.outcome(message);
          if (pending.open.size === 0) {
            pending.end({ kind: "complete" });
          }
          this.#options.onCapacity?.();
        }
        return undefined;
      }
      case "heartbeat": {
        const now = Date.now();
        const capacity = readCapacity(message.capacity);
        if (capacity !== undefined) {
          const before = session.report.capacity;
          session.report = { capacity, ours: session.ours(), at: now };
          if (
            capacity.max > before.max ||
            capacity.inFlight < before.inFlight ||
            (capacity.accepting !== false && before.accepting === false)
          ) {
            this.#options.onCapacity?.();
          }
        }
        const running = message.running;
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
    session.resuming = false;
    clearTimeout(session.expiry);
    session.expiry = undefined;
    session.channel.dispose();
    this.#live.delete(session);
    this.#ring = [...this.#live];
    if (!this.#closed && end.kind !== "closed") {
      this.#lost += 1;
    }
    for (const pending of [...session.invokes]) {
      pending.end(end);
    }
    for (const deliver of session.replies.values()) {
      deliver(undefined);
    }
    session.replies.clear();
    for (const deliver of session.statuses.splice(0)) {
      deliver(undefined);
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
          if (session.resuming) {
            continue;
          }
          const quiet = now - session.heardAt;
          if (quiet >= livenessTimeoutMs) {
            const duplex = session.duplex;
            this.#dropped(session, duplex, {
              kind: "cut",
              reason: `nothing arrived on it for ${livenessTimeoutMs}ms, though the executor sends a heartbeat more often`,
            });
            void duplex
              .close({
                code: "LIVENESS",
                reason: "no frame within the liveness timeout",
              })
              .catch(() => {});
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

/** Waits `ms`, or less when `signal` aborts first. */
function sleepUnless(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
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

/** A heartbeat's `capacity`, when it has the shape one takes. */
function readCapacity(value: unknown): RemoteCapacity | undefined {
  if (
    typeof value !== "object" ||
    value === null ||
    !("inFlight" in value) ||
    !("max" in value) ||
    typeof value.inFlight !== "number" ||
    typeof value.max !== "number"
  ) {
    return undefined;
  }
  const accepting = "accepting" in value ? value.accepting : undefined;
  return {
    inFlight: value.inFlight,
    max: value.max,
    ...(typeof accepting === "boolean" ? { accepting } : {}),
  };
}
