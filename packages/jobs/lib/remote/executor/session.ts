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
 * `ping`, `health` and `status`.
 *
 * A session outlives its channel. When the channel drops, the session is
 * kept, detached, for `resultRetentionMs`: its attempts run on, and what
 * they send waits in the outbox. A `hello` that names it (`resume`) and
 * whose `received` it can honour attaches it to the new channel, and both
 * sides send again what the other has not received. A session that cannot
 * be resumed (its outbox overflowed while detached, its time ran out, or
 * it ended) leaves its unacknowledged outcomes with the executor, which
 * answers `status` from them. Internal; browser-safe.
 */

import type { HmacSha256 } from "../mac";
import type { RemoteNonceStore } from "../nonce";
import type { FrameMessage } from "../protocol/frame";
import type { DatagramLink } from "../protocol/datagram";
import { datagramLinkOf } from "../protocol/datagram";
import type {
  CloseMessage,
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
  RemoteRetainedOutcome,
  RemoteRunningAttempt,
  WelcomeMessage,
} from "../types";
import type { AttemptEvent } from "./attempt";
import type {
  ExecutorSession,
  ExecutorSessionClose,
  ExecutorSessionIO,
} from "./types";
import { ConfigError, RemoteMessageTooLargeError } from "../../shared/errors";
import { WORKER_PROTOCOL_VERSION } from "../constants";
import {
  admitHello,
  createFrameNonce,
  HELLO_SID,
  sessionId,
} from "../protocol/frame";
import {
  messageFrameBytes,
  SESSION_ACK_DELAY_MS,
  SessionChannel,
} from "../protocol/session";
import { parseRemoteMessage } from "../schemas";

/** The protocol versions a session speaks. */
const PROTOCOLS: readonly number[] = [WORKER_PROTOCOL_VERSION];

/** How long a dialler has to send `hello` once the channel opens, in ms. */
const HELLO_TIMEOUT_MS = 10_000;

/** The longest bare-ack delay a `hello` may ask for, in ms. */
const MAX_ACK_DELAY_MS = 1_000;

/** The shortest heartbeat period of a session this side dialled, in ms. */
const MIN_DIALLED_HEARTBEAT_MS = 250;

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
  /** The isolation it declares in a `hello`, when it declares one. */
  isolation?: HelloMessage["isolation"];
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
  /** The outbox bound of each session, in bytes: `resumeBufferBytes`. */
  resumeBufferBytes: number;
  /** How long a dropped session is kept for a resume, in ms: `resultRetentionMs`. */
  resultRetentionMs: number;
  /** The detached and attached sessions a `hello` may resume, by session id. */
  resumable: Map<string, ResumableSession>;
  /**
   * Keeps an outcome for `status` to answer from, from the moment it is
   * sent until the gateway acknowledges it (or for `resultRetentionMs`, once
   * no session will deliver it).
   */
  retain: (ref: RemoteJobRef, outcome: RemoteOutcome) => void;
  /** Lets go of an outcome the gateway has acknowledged. */
  release: (ref: RemoteJobRef) => void;
  /** The author's logger, never throwing. */
  log: (
    level: "debug" | "info" | "warn" | "error",
    message: string,
    fields?: Record<string, unknown>,
  ) => void;
}

/** A session a `hello` may resume, as {@link ExecutorSessionCore.resumable} holds it. */
export interface ResumableSession {
  /** Whether a resume from `received` by `worker`, sealed as `seal` says, can be honoured now. */
  canResume: (
    received: number,
    worker: string | undefined,
    seal: boolean,
  ) => boolean;
  /** Carries the session on `conn` from now on, after sending `welcome`. */
  resume: (conn: SessionConnection, hello: HelloMessage) => Promise<void>;
}

/** One channel a session runs over: what a resume moves it to. */
export interface SessionConnection {
  /** The host's channel. */
  readonly io: ExecutorSessionIO;
  /** The label for logs. */
  readonly label: string;
  /** The channel's frames, after the `hello`. */
  readonly frames: AsyncIterator<Uint8Array>;
  /** Settles the channel's `closed`. */
  readonly finish: (close: {
    clean: boolean;
    code?: string;
    reason?: string;
  }) => void;
  /** Ends the whole session: what the channel's `close()` calls. */
  end?: (code: string, reason?: string) => Promise<void>;
  /** Which key verified the `hello`: a new session signs with it. */
  readonly keyIndex: number;
  /**
   * Whether the session the `hello` opens is sealed (binary frames only):
   * asked by the gateway, or the channel is not declared confidential. A
   * resume is honoured only into a session sealed the same way.
   */
  readonly seal: boolean;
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
  if (encoding !== "text" && encoding !== "binary") {
    throw new ConfigError(
      `acceptSession(): a transport carries "text" or "binary" frames, and this one declares encoding ${JSON.stringify(encoding)}`,
    );
  }
  const confidential = io.capabilities.confidential;
  if (confidential !== undefined && typeof confidential !== "boolean") {
    throw new ConfigError(
      "acceptSession(): capabilities.confidential is a boolean",
    );
  }
}

/**
 * Outcomes no session delivered, by attempt id, each kept for `ttlMs`:
 * what `status` answers from when the session that carried them is gone.
 * Swept as entries are added, so it holds nothing past its time for long.
 */
export class OutcomeRetention {
  readonly #ttlMs: number;
  /** Each outcome and when it expires, oldest first (a `Map` keeps insertion order). */
  readonly #kept = new Map<
    string,
    { readonly outcome: RemoteRetainedOutcome; readonly until: number }
  >();

  constructor(
    /** How long each outcome is kept, in ms. */
    ttlMs: number,
  ) {
    this.#ttlMs = ttlMs;
  }

  /** Lets go of attempt `id`'s outcome. */
  delete(id: string): void {
    this.#kept.delete(id);
  }

  /** Keeps `outcome` for attempt `id`. */
  set(id: string, outcome: RemoteRetainedOutcome): void {
    const now = Date.now();
    this.#sweep(now);
    this.#kept.delete(id);
    this.#kept.set(id, { outcome, until: now + this.#ttlMs });
  }

  /** The outcome kept for attempt `id`, while it is. */
  get(id: string): RemoteRetainedOutcome | undefined {
    const entry = this.#kept.get(id);
    if (entry === undefined) {
      return undefined;
    }
    if (entry.until <= Date.now()) {
      this.#kept.delete(id);
      return undefined;
    }
    return entry.outcome;
  }

  /** Drops what has expired, from the oldest. */
  #sweep(now: number): void {
    for (const [id, entry] of this.#kept) {
      if (entry.until > now) {
        return;
      }
      this.#kept.delete(id);
    }
  }
}

/** An attempt's outcome on its way to the gateway, kept until it is acknowledged. */
interface SentOutcome {
  /** The attempt. */
  readonly ref: RemoteJobRef;
  /** Its outcome. */
  readonly outcome: RemoteOutcome;
  /** The `seq` of the frame carrying it. */
  readonly seq: number;
}

/** The welcome's `features`: the executor's, plus the session's own. */
function sessionFeatures(core: ExecutorSessionCore): Record<string, string> {
  return { ...core.document().features, session: "v1", resume: "v1" };
}

/** The bare-ack delay a `hello` asks for, within bounds. */
function ackDelayOf(hello: HelloMessage): number {
  const asked = hello.want?.ackDelayMs;
  return asked === undefined
    ? SESSION_ACK_DELAY_MS
    : Math.min(Math.max(0, asked), MAX_ACK_DELAY_MS);
}

/**
 * Runs the protocol over `io` until the channel ends. `register` is told
 * once a new session is live, and `unregister` when it ends for good: a
 * resumed session stays registered across its channels.
 */
export function acceptExecutorSession(
  core: ExecutorSessionCore,
  io: ExecutorSessionIO,
  register: (session: LiveExecutorSession) => void,
  unregister: (session: LiveExecutorSession) => void,
): ExecutorSession {
  checkIo(io);
  const label = typeof io.label === "string" ? io.label : "session";
  const binary = io.capabilities.encoding === "binary";
  let settle!: (close: ExecutorSessionClose) => void;
  const closed = new Promise<ExecutorSessionClose>((resolve) => {
    settle = resolve;
  });
  let finished = false;
  const finish = (close: ExecutorSessionClose): void => {
    if (!finished) {
      finished = true;
      settle(close);
    }
  };
  /** The connection, once the hello made one: its session's `end`. */
  let conn: SessionConnection | undefined;
  /** Ends the channel before any session runs on it. */
  const refuse = async (code: string | undefined, reason: string) => {
    await io
      .close({ ...(code === undefined ? {} : { reason: code }) })
      .catch(() => {});
    finish({
      clean: false,
      ...(code === undefined ? {} : { code }),
      reason,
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
        await refuse(undefined, "no hello");
        return;
      }
      // A throwaway channel verifies the hello: no session exists yet.
      const opening = new SessionChannel({
        role: "e",
        keys: core.keys,
        mac: core.mac,
        encoding: binary ? "binary" : "text",
        send: (frame) => io.send(frame),
        ...(io.capabilities.maxFrameBytes === undefined
          ? {}
          : { maxFrameBytes: io.capabilities.maxFrameBytes }),
        ...datagramOption(io),
      });
      const opened = await opening.receiveHandshake(first.value, HELLO_SID);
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
        await refuse("SIGNATURE_INVALID", "hello refused");
        return;
      }
      const greeting = hello.value as HelloMessage;
      /**
       * Refuses a hello that verified. On binary frames the refusal is a
       * MAC'd `close` in the welcome's place, under the key that verified
       * the hello, since a stream binding has no close reason of its own.
       */
      const refuseVerified = async (
        code: string,
        reason: string,
        extra: Partial<CloseMessage> = {},
      ) => {
        if (binary) {
          opening.useKey(opened.keyIndex);
          const close: CloseMessage = {
            op: "close",
            // A hello that does not parse as one is the protocol's VALIDATION.
            code: code === "malformed" ? "VALIDATION" : code,
            ...extra,
            at: Date.now(),
          };
          await opening
            .handshake(close as unknown as FrameMessage, greeting.nonce)
            .catch(() => {});
        }
        await refuse(code, reason);
      };
      const admitted = await admitHello(greeting as unknown as FrameMessage, {
        nonces: core.nonces,
      });
      if (!admitted.ok) {
        core.log("warn", "A session's hello was refused", {
          session: label,
          code: admitted.code,
          detail: admitted.detail,
        });
        await refuseVerified(admitted.code, admitted.detail);
        return;
      }
      if (!greeting.protocols.some((version) => PROTOCOLS.includes(version))) {
        await refuseVerified("UNSUPPORTED_PROTOCOL", "no protocol in common", {
          supported: [...PROTOCOLS],
        });
        return;
      }
      if (greeting.seal === true && !binary) {
        // Text frames have no sealed form: the gateway would expect what
        // this side cannot give.
        await refuse("VALIDATION", "seal asked on text frames");
        return;
      }
      // Sealed when the gateway asks, or when this side cannot vouch for
      // the channel: a binary transport not declared confidential.
      const seal =
        binary &&
        (greeting.seal === true || io.capabilities.confidential !== true);
      conn = {
        io,
        label,
        frames: iterator,
        finish,
        keyIndex: opened.keyIndex,
        seal,
      };
      const asked = greeting.resume ?? undefined;
      const held =
        asked === undefined ? undefined : core.resumable.get(asked.sid);
      if (
        asked !== undefined &&
        held !== undefined &&
        held.canResume(asked.received, greeting.worker?.id, seal)
      ) {
        await held.resume(conn, greeting);
        return;
      }
      const state = new SessionState(
        core,
        greeting,
        label,
        register,
        unregister,
      );
      await state.start(conn);
    } catch (error) {
      clearTimeout(helloTimer);
      await refuse(
        undefined,
        error instanceof Error ? error.message : String(error),
      );
    }
  })();

  return {
    label,
    closed,
    close: async (options) => {
      if (conn?.end !== undefined) {
        await conn.end(options?.code ?? "DRAINING", options?.reason);
        return;
      }
      await refuse(options?.code ?? "DRAINING", options?.reason ?? "closed");
    },
  };
}

/**
 * One session: its sequence, its outbox and the attempts it carries, over
 * whichever channel it is attached to.
 */
class SessionState implements ResumableSession {
  readonly #core: ExecutorSessionCore;
  /**
   * The hello that opened it: its worker, its timings. `undefined` for a
   * session this side dialled, which the gateway's welcome opened.
   */
  readonly #greeting: HelloMessage | undefined;
  readonly #unregister: (session: LiveExecutorSession) => void;
  readonly #register: (session: LiveExecutorSession) => void;
  /** The frame channel, which outlives each connection. */
  #channel!: SessionChannel;
  /** Whether {@link #channel} is set: `start()` or `startDialled()` ran. */
  #opened = false;
  /** The connection it runs over now; `undefined` while detached. */
  #conn: SessionConnection | undefined;
  /** Whether it has ended for good: nothing is sent, nothing resumes. */
  #ended = false;
  /** The code or reason it ended with, once it has. */
  #endedWith: string | undefined;
  /** The heartbeat period settled in the welcome, in ms. */
  #heartbeatMs = 0;
  /** The heartbeat timer, while attached. */
  #beat: ReturnType<typeof setInterval> | undefined;
  /** The timer that gives up on a detached session. */
  #expiry: ReturnType<typeof setTimeout> | undefined;
  /** Attempts running for this session, by job and attempt. */
  readonly #running = new Map<string, RemoteRunningAttempt>();
  /** The queue of each run this session carries, by job and attempt: what a `message` frame names it by. */
  readonly #runQueues = new Map<string, RemoteJobRef["queue"]>();
  /** Outcomes sent and not yet acknowledged, by job and attempt. */
  readonly #outcomes = new Map<string, SentOutcome>();
  /** The largest frame a run's message may make here. */
  #messageLimit = 0;
  /** Whether this session has been told to send nothing new. */
  #draining = false;
  /** Whether the session's frames are sealed: fixed by its first `hello`. */
  #seal = false;
  /** Each job's run until its outcome is queued: what `idle()` waits for. */
  readonly #pending = new Set<Promise<void>>();
  /** The session as the executor's registry holds it. */
  readonly live: LiveExecutorSession;

  constructor(
    core: ExecutorSessionCore,
    greeting: HelloMessage | undefined,
    label: string,
    register: (session: LiveExecutorSession) => void,
    unregister: (session: LiveExecutorSession) => void,
  ) {
    this.#core = core;
    this.#greeting = greeting;
    this.#register = register;
    this.#unregister = unregister;
    // Settles when the session ends for good: no channel's close does that.
    let settle!: (close: ExecutorSessionClose) => void;
    const closed = new Promise<ExecutorSessionClose>((resolve) => {
      settle = resolve;
    });
    this.#settle = settle;
    this.live = {
      label,
      closed,
      close: async (options) => {
        await this.end(true, options?.code ?? "DRAINING", options?.reason);
      },
      idle: async () => {
        while (this.#pending.size > 0) {
          await Promise.allSettled([...this.#pending]);
        }
      },
      drain: async () => {
        if (this.#ended || this.#draining) {
          return;
        }
        this.#draining = true;
        await this.#channel
          .send({ op: "close", code: "DRAINING", drain: true, at: Date.now() })
          .catch(() => {});
      },
    };
  }

  /** Settles {@link live}'s `closed`. */
  readonly #settle: (close: ExecutorSessionClose) => void;

  /** Answers the hello with a new session, then serves `conn`. */
  async start(conn: SessionConnection): Promise<void> {
    const core = this.#core;
    const greeting = this.#greeting!;
    const io = conn.io;
    this.#opened = true;
    this.#channel = new SessionChannel({
      role: "e",
      keys: core.keys,
      mac: core.mac,
      encoding: io.capabilities.encoding === "binary" ? "binary" : "text",
      send: (frame) => io.send(frame),
      outboxBytes: core.resumeBufferBytes,
      ackDelayMs: ackDelayOf(greeting),
      onFull: () => {
        // A detached session that fills its outbox cannot be resumed
        // without losing frames: give it up, keeping its outcomes.
        if (this.#conn === undefined) {
          void this.end(
            false,
            undefined,
            "its outbox overflowed while detached",
          );
        }
      },
      ...(io.capabilities.maxFrameBytes === undefined
        ? {}
        : { maxFrameBytes: io.capabilities.maxFrameBytes }),
      ...datagramOption(io),
    });
    this.#messageLimit = Math.min(
      core.maxMessageBytes,
      io.capabilities.maxFrameBytes ?? core.maxMessageBytes,
    );
    const asked = greeting.want?.heartbeatMs ?? greeting.want?.keepaliveMs;
    this.#heartbeatMs = Math.max(core.heartbeatMs, asked ?? core.heartbeatMs);
    const nonce = createFrameNonce();
    // Everything from the welcome on is signed with the key that verified
    // the hello, which a gateway still on an older key can read.
    this.#channel.useKey(conn.keyIndex);
    this.#seal = conn.seal;
    await this.#channel.handshake(
      this.#welcome(nonce, null, io),
      greeting.nonce,
    );
    const sid = sessionId(greeting.nonce, nonce);
    await this.#channel.begin(sid, conn.seal);
    core.resumable.set(sid, this);
    this.#register(this.live);
    this.#attach(conn);
    if (core.draining()) {
      await this.live.drain();
    }
    await this.#serve(conn);
  }

  /**
   * Dialled: the session the gateway's `welcome` opened on `conn`, under
   * `sid`. Its terms are the welcome's: a heartbeat within its
   * `keepaliveMs`, frames no larger than its `maxMessageBytes`.
   */
  async startDialled(
    conn: SessionConnection,
    welcome: WelcomeMessage,
    sid: string,
  ): Promise<void> {
    const core = this.#core;
    const io = conn.io;
    this.#opened = true;
    this.#channel = new SessionChannel({
      role: "e",
      keys: core.keys,
      mac: core.mac,
      encoding: io.capabilities.encoding === "binary" ? "binary" : "text",
      send: (frame) => io.send(frame),
      outboxBytes: core.resumeBufferBytes,
      onFull: () => {
        if (this.#conn === undefined) {
          void this.end(
            false,
            undefined,
            "its outbox overflowed while detached",
          );
        }
      },
      ...(io.capabilities.maxFrameBytes === undefined
        ? {}
        : { maxFrameBytes: io.capabilities.maxFrameBytes }),
      ...datagramOption(io),
    });
    this.#messageLimit = Math.min(
      core.maxMessageBytes,
      io.capabilities.maxFrameBytes ?? core.maxMessageBytes,
      welcome.maxMessageBytes ?? core.maxMessageBytes,
    );
    // The worker drops a session it has not heard from in a few keepalive
    // intervals, so the heartbeat comes within one.
    const keepalive = welcome.timing?.keepaliveMs;
    this.#heartbeatMs =
      keepalive === undefined
        ? core.heartbeatMs
        : Math.max(
            MIN_DIALLED_HEARTBEAT_MS,
            Math.min(core.heartbeatMs, keepalive),
          );
    // Signed with the key that verified the welcome; sealed when agreed.
    this.#channel.useKey(conn.keyIndex);
    this.#seal = conn.seal;
    await this.#channel.begin(sid, conn.seal);
    this.#register(this.live);
    this.#attach(conn);
    if (core.draining()) {
      await this.live.drain();
    }
    await this.#serve(conn);
  }

  /**
   * Dialled: carries the session on `conn` again, once the gateway's
   * `welcome` resumed it from `received`. Resolves when `conn` ends.
   */
  async resumeDialled(
    conn: SessionConnection,
    received: number,
  ): Promise<void> {
    clearTimeout(this.#expiry);
    this.#expiry = undefined;
    this.#conn = conn;
    this.#relink(conn);
    this.#channel.attach((frame) => conn.io.send(frame), received);
    this.#arm(conn);
    this.#core.log("debug", "A session was resumed", {
      session: conn.label,
      received,
    });
    await this.#serve(conn);
  }

  /** The session id, once the handshake made one. */
  get sid(): string | undefined {
    return this.#opened ? this.#channel.sid : undefined;
  }

  /** The last `seq` delivered from the gateway: a resume's `received`. */
  get delivered(): number {
    return this.#channel.delivered;
  }

  /** Whether it has ended for good. */
  get ended(): boolean {
    return this.#ended;
  }

  /** The code (or the gateway's close code) it ended with. */
  get endedWith(): string | undefined {
    return this.#endedWith;
  }

  /** Whether a channel carries it now. */
  get attached(): boolean {
    return this.#conn !== undefined;
  }

  /** Whether the gateway may resume it from `received`: a dialled session's check. */
  canAttach(received: number, seal = false): boolean {
    return (
      !this.#ended && seal === this.#seal && this.#channel.canAttach(received)
    );
  }

  /** A datagram session moves to the link of the connection resuming it. */
  #relink(conn: SessionConnection): void {
    const link = datagramLinkOf(conn.io);
    if (link !== undefined) {
      this.#channel.relink(link);
    }
  }

  /** The welcome: the handshake document and the session's terms. */
  #welcome(
    nonce: string,
    resumed: WelcomeMessage["resumed"],
    io?: ExecutorSessionIO,
  ): FrameMessage {
    const resetToken = datagramLinkOf(io)?.resetToken;
    const core = this.#core;
    const greeting = this.#greeting!;
    const now = Date.now();
    return {
      op: "welcome",
      v: WORKER_PROTOCOL_VERSION,
      protocol: WORKER_PROTOCOL_VERSION,
      role: "executor",
      nonce,
      ...core.document(),
      // The smaller of the executor's own and the channel's: what this
      // session carries, so the worker refuses a larger frame itself.
      maxMessageBytes: this.#messageLimit,
      timing: {
        ...(greeting.want?.keepaliveMs === undefined
          ? {}
          : { keepaliveMs: greeting.want.keepaliveMs }),
        heartbeatMs: this.#heartbeatMs,
      },
      capacity: core.capacity(),
      features: sessionFeatures(core),
      resumed,
      ...(this.#seal ? { seal: true } : {}),
      ...(resetToken === undefined ? {} : { resetToken }),
      now,
      at: now,
    } satisfies WelcomeMessage as unknown as FrameMessage;
  }

  /**
   * Whether a `hello` asking to resume from `received` can: the same worker,
   * a point the channel can replay from, and a session sealed as the new
   * channel needs (`seal`), so a resume never changes whether frames are
   * sealed.
   */
  canResume(
    received: number,
    worker: string | undefined,
    seal: boolean,
  ): boolean {
    return (
      !this.#ended &&
      // A session this side dialled is resumed by dialling, never by a hello.
      this.#greeting !== undefined &&
      worker === this.#greeting.worker?.id &&
      seal === this.#seal &&
      this.#channel.canAttach(received)
    );
  }

  async resume(conn: SessionConnection, hello: HelloMessage): Promise<void> {
    const resume = hello.resume!;
    const previous = this.#conn;
    if (previous !== undefined) {
      // A channel the gateway gave up on, still open here: superseded.
      this.#detach(previous, "SUPERSEDED", "superseded by a resumed channel");
      void previous.io.close({ reason: "SUPERSEDED" }).catch(() => {});
    }
    clearTimeout(this.#expiry);
    this.#expiry = undefined;
    const welcome = this.#welcome(
      createFrameNonce(),
      {
        sid: resume.sid,
        received: this.#channel.delivered,
      },
      conn.io,
    );
    this.#conn = conn;
    this.#relink(conn);
    this.#channel.attach((frame) => conn.io.send(frame), resume.received, {
      message: welcome,
      sid: hello.nonce,
    });
    this.#arm(conn);
    this.#core.log("debug", "A session was resumed", {
      session: conn.label,
      received: resume.received,
    });
    await this.#serve(conn);
  }

  /** Makes `conn` the session's channel: heartbeats on it, `close()` ends the session. */
  #attach(conn: SessionConnection): void {
    this.#conn = conn;
    this.#arm(conn);
  }

  /** Starts the heartbeat on the attached channel. */
  #arm(conn: SessionConnection): void {
    conn.end = (code, reason) => this.end(true, code, reason);
    clearInterval(this.#beat);
    this.#beat = setInterval(() => {
      this.#prune();
      this.#send({
        op: "heartbeat",
        running: [...this.#running.values()],
        capacity: this.#core.capacity(),
        at: Date.now(),
      });
    }, this.#heartbeatMs);
  }

  /**
   * The channel `conn` dropped: the session goes on without one, for a
   * resume, until {@link ExecutorSessionCore.resultRetentionMs} passes.
   */
  #detach(
    conn: SessionConnection,
    code: string | undefined,
    reason: string,
  ): void {
    if (this.#conn !== conn) {
      return;
    }
    this.#conn = undefined;
    this.#channel.detach();
    clearInterval(this.#beat);
    this.#beat = undefined;
    conn.finish({
      clean: false,
      ...(code === undefined ? {} : { code }),
      reason,
    });
    if (this.#ended) {
      return;
    }
    clearTimeout(this.#expiry);
    this.#expiry = setTimeout(() => {
      void this.end(false, undefined, "no resume within resultRetentionMs");
    }, this.#core.resultRetentionMs);
    // A dropped session with nothing in flight need not hold the process.
    (this.#expiry as { unref?: () => void }).unref?.();
  }

  /**
   * Ends the session for good: sends `close` when attached and `code` is
   * given, closes the channel, and leaves every unacknowledged outcome with
   * the executor for `status`.
   */
  async end(
    clean: boolean,
    code?: string,
    reason?: string,
    sendClose = true,
  ): Promise<void> {
    if (this.#ended) {
      return;
    }
    this.#ended = true;
    this.#endedWith = code ?? reason;
    clearInterval(this.#beat);
    clearTimeout(this.#expiry);
    const conn = this.#conn;
    const sid = this.#channel.sid;
    if (sid !== undefined) {
      this.#core.resumable.delete(sid);
    }
    if (
      conn !== undefined &&
      sendClose &&
      sid !== undefined &&
      code !== undefined
    ) {
      await this.#channel
        .send({ op: "close", code, at: Date.now() })
        .catch(() => {});
    }
    // What was not acknowledged stays with the executor, for `status`, for
    // resultRetentionMs from now.
    this.#prune();
    for (const sent of this.#outcomes.values()) {
      this.#core.retain(sent.ref, sent.outcome);
    }
    this.#outcomes.clear();
    this.#channel.dispose();
    this.#conn = undefined;
    if (conn !== undefined) {
      await conn.io
        .close({ ...(code === undefined ? {} : { reason: code }) })
        .catch(() => {});
      conn.finish({
        clean,
        ...(code === undefined ? {} : { code }),
        ...(reason === undefined ? {} : { reason }),
      });
    }
    this.#unregister(this.live);
    this.#settle({
      clean,
      ...(code === undefined ? {} : { code }),
      ...(reason === undefined ? {} : { reason }),
    });
  }

  /** Drops the outcomes the gateway has acknowledged. */
  #prune(): void {
    const acknowledged = this.#channel.acknowledged;
    for (const [key, sent] of this.#outcomes) {
      if (sent.seq <= acknowledged) {
        this.#outcomes.delete(key);
        this.#core.release(sent.ref);
      }
    }
  }

  /** Sends one message: into the outbox, and to the channel when attached. */
  #send(message: FrameMessage): void {
    if (this.#ended) {
      return;
    }
    const conn = this.#conn;
    void this.#channel.send(message).catch(() => {
      // The frame stays in the outbox; the channel is gone.
      if (conn !== undefined) {
        this.#detach(conn, undefined, "the channel refused a frame");
      }
    });
  }

  /** Sends an attempt's outcome, kept until the gateway acknowledges it. */
  #deliver(
    ref: RemoteJobRef,
    outcome: RemoteOutcome,
    frame: FrameMessage,
  ): void {
    if (this.#ended) {
      this.#core.retain(ref, outcome);
      return;
    }
    this.#core.retain(ref, outcome);
    this.#send(frame);
    this.#outcomes.set(`${ref.job}#${ref.attempt}`, {
      ref,
      outcome,
      seq: this.#channel.sent,
    });
  }

  /** One invoke: each job run, its frames sent as they happen. */
  #invoke(message: InvokeMessage): void {
    const core = this.#core;
    const envelope = {
      ...message,
      worker: message.worker ??
        this.#greeting?.worker ?? { id: "unknown", key: "unknown" },
    } as InvokeEnvelope;
    const seen = new Set<string>();
    const { maxBatch } = core.document();
    envelope.jobs.forEach((job, index) => {
      if (seen.has(job.id)) {
        return;
      }
      seen.add(job.id);
      const key = `${job.id}#${job.attempt}`;
      const queue = { ns: envelope.namespace, queue: envelope.queue };
      if (envelope.kind === "run") {
        this.#runQueues.set(key, queue);
      }
      if (this.#draining || core.draining() || index >= maxBatch) {
        this.#send({
          ...core.reject(
            job,
            this.#draining || core.draining() ? "DRAINING" : "BUSY",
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
          this.#running.set(key, {
            job: job.id,
            attempt: job.attempt,
            since: Date.now(),
          });
          this.#send({
            op: "accepted",
            job: job.id,
            attempt: job.attempt,
            fence: job.fence,
            ...(duplicate ? { duplicate: true } : {}),
            at: Date.now(),
          });
        },
        event: (event) => {
          this.#send(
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
          if (this.#ended) {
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
          if (size > this.#messageLimit) {
            throw new RemoteMessageTooLargeError(size, this.#messageLimit, {
              run: job.id,
            });
          }
          this.#send(frame);
          return true;
        },
      };
      const run: Promise<void> = core
        .runJob(envelope, job, watch)
        .then((outcome) => {
          this.#running.delete(key);
          this.#runQueues.delete(key);
          // Lines already sent as frames are not sent twice.
          const { logs, ...rest } = outcome as RemoteOutcome & {
            logs?: unknown;
          };
          this.#deliver({ queue, job: job.id, attempt: job.attempt }, outcome, {
            ...(streamed || logs === undefined ? rest : outcome),
            at: Date.now(),
          } as FrameMessage);
        })
        .catch((error: unknown) => {
          this.#running.delete(key);
          this.#runQueues.delete(key);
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
          this.#pending.delete(run);
        });
      this.#pending.add(run);
    });
  }

  /** Reads `conn`'s frames until it ends, or another channel supersedes it. */
  async #serve(conn: SessionConnection): Promise<void> {
    const core = this.#core;
    const channel = this.#channel;
    try {
      for (;;) {
        const next = await conn.frames.next();
        if (this.#conn !== conn) {
          return;
        }
        if (next.done === true) {
          break;
        }
        const receipt = await channel.receive(next.value);
        if (this.#conn !== conn) {
          return;
        }
        if (receipt.kind === "drop") {
          continue;
        }
        if (receipt.kind === "fatal") {
          core.log("warn", "A session ended on a bad frame", {
            session: conn.label,
            code: receipt.code,
            detail: receipt.detail,
          });
          await this.end(false, receipt.code, receipt.detail);
          return;
        }
        // A datagram that completes held fragments carries several.
        const messages =
          receipt.kind === "messages" ? receipt.messages : [receipt.message];
        for (const received of messages) {
          if (this.#conn !== conn) {
            return;
          }
          const parsed = parseRemoteMessage(received);
          if (!parsed.ok) {
            this.#send({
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
              this.#invoke(message as InvokeMessage);
              break;
            case "cancel":
              core.cancel(message.jobs, message.reason);
              break;
            case "message": {
              const queue = this.#runQueues.get(
                `${message.run}#${message.attempt}`,
              );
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
                    session: conn.label,
                    run: message.run,
                  },
                );
              }
              break;
            }
            case "ping":
              this.#send({
                op: "pong",
                id: message.id,
                capacity: core.capacity(),
                at: Date.now(),
              });
              break;
            case "health": {
              const health = await core.health();
              this.#send({
                op: "health-result",
                id: message.id,
                ok: health.ok && !this.#draining && !core.draining(),
                capacity: health.capacity,
                checks: health.checks,
                at: Date.now(),
              } as FrameMessage);
              break;
            }
            case "status":
              this.#send({
                op: "status-result",
                jobs: await Promise.all(message.jobs.map(core.status)),
                at: Date.now(),
              } as FrameMessage);
              break;
            case "close":
              await this.end(true, undefined, message.code, false);
              return;
            case "problem":
              core.log("warn", "The gateway reported a problem on a session", {
                session: conn.label,
                code: message.problem.code,
              });
              break;
            default:
              this.#send({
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
      }
      this.#detach(conn, undefined, "the channel ended");
    } catch (error) {
      this.#detach(
        conn,
        undefined,
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}

/** How one channel of a dialled session ended, for the dialler. */
export type DialledRun =
  | {
      /** The worker sent no `welcome` this side could take: it refused the `hello`, or the channel ended first. */
      readonly kind: "refused";
      /** What happened, safe to log. */
      readonly detail: string;
      /** The code of the worker's signed refusal, on a binding that carries one as a frame (tcp). */
      readonly code?: string;
    }
  | {
      /** The channel dropped; the session is held for a resume. */
      readonly kind: "detached";
    }
  | {
      /** The session ended for good: the worker closed it, or this side did. */
      readonly kind: "ended";
      /** The close code, when one was given. */
      readonly code?: string;
    };

/**
 * One dialled session slot: the session it holds, across the channels the
 * dialler opens for it. What `RemoteExecutor`'s internal dial member hands
 * a dialler (`dialWebSocket`, a reverse TCP dialler).
 */
export interface ExecutorDial {
  /** Whether a session is held for a resume: dropped, not given up. */
  readonly held: boolean;
  /** Whether a channel carries the session now. */
  readonly connected: boolean;
  /** The worker's own direct address, from its last `welcome`, for a resume. */
  readonly resumeAt: string | undefined;
  /**
   * Runs the protocol over `io`: sends the `hello` (asking to resume the
   * held session, when there is one), reads the `welcome`, then serves the
   * session until the channel ends. With `fresh: false`, a welcome that
   * does not resume opens no new session: the channel is closed.
   */
  run: (
    io: ExecutorSessionIO,
    options?: {
      /** Whether a new session may be opened. Default `true`. */
      readonly fresh?: boolean;
    },
  ) => Promise<DialledRun>;
  /** Gives up the held session: its unacknowledged outcomes stay with the executor, for `status`. */
  abandon: (reason: string) => Promise<void>;
}

/** Who a dialled `hello` says it is. */
export interface DialIdentity {
  /** This executor's id, random per process: the worker counts its capacity once. */
  readonly executor: string;
  /** The name the `hello` carries, matched against the worker's accepted executors. */
  readonly name?: string;
}

/** Closes `io` with `reason`, never throwing. */
async function closeQuietly(
  io: ExecutorSessionIO,
  reason?: string,
): Promise<void> {
  await io
    .close({ ...(reason === undefined ? {} : { reason }) })
    .catch(() => {});
}

/** What a worker's signed refusal of a dialling executor means, by its code. */
const REFUSAL_MEANINGS: Readonly<Record<string, string>> = {
  EXECUTOR_UNKNOWN:
    "the worker's listen.executors does not list this executor's name",
  UNSUPPORTED_PROTOCOL:
    "the worker speaks no protocol version this executor offers",
};

/**
 * A dialled session slot over `core`. The executor dials the worker, so it
 * sends the `hello`, carrying its handshake document, and the worker's
 * `welcome` opens the session (or resumes the one the `hello` names).
 */
export function createExecutorDial(
  core: ExecutorSessionCore,
  identity: DialIdentity,
  register: (session: LiveExecutorSession) => void,
  unregister: (session: LiveExecutorSession) => void,
): ExecutorDial {
  let state: SessionState | undefined;
  let resumeAt: string | undefined;
  const heldState = (): SessionState | undefined =>
    state !== undefined && !state.ended ? state : undefined;
  const outcome = (session: SessionState): DialledRun =>
    session.ended
      ? {
          kind: "ended",
          ...(session.endedWith === undefined
            ? {}
            : { code: session.endedWith }),
        }
      : { kind: "detached" };

  const run = async (
    io: ExecutorSessionIO,
    options?: { readonly fresh?: boolean },
  ): Promise<DialledRun> => {
    checkIo(io);
    const label = typeof io.label === "string" ? io.label : "session";
    const held = heldState();
    // A binary channel not declared confidential asks for a seal: this side
    // dials, so it is the one that cannot vouch for the path.
    const binary = io.capabilities.encoding === "binary";
    const ask = binary && io.capabilities.confidential !== true;
    const iterator = io.frames[Symbol.asyncIterator]();
    const nonce = createFrameNonce();
    const now = Date.now();
    const document = core.document();
    const hello = {
      op: "hello",
      v: WORKER_PROTOCOL_VERSION,
      protocols: [...PROTOCOLS],
      role: "executor",
      nonce,
      t: Math.floor(now / 1000),
      executor: identity.executor,
      ...document,
      ...(identity.name === undefined ? {} : { name: identity.name }),
      // The largest frame this channel carries to the executor.
      maxMessageBytes: Math.min(
        core.maxMessageBytes,
        io.capabilities.maxFrameBytes ?? core.maxMessageBytes,
      ),
      timing: { heartbeatMs: core.heartbeatMs },
      capacity: core.capacity(),
      ...(core.isolation === undefined ? {} : { isolation: core.isolation }),
      features: sessionFeatures(core),
      ...(held === undefined
        ? {}
        : { resume: { sid: held.sid!, received: held.delivered } }),
      ...(ask ? { seal: true } : {}),
      at: now,
    } satisfies HelloMessage;
    // The handshake frames are MAC'd outside any session.
    const opening = new SessionChannel({
      role: "e",
      keys: core.keys,
      mac: core.mac,
      ...(binary ? { encoding: "binary" as const } : {}),
      send: (frame) => io.send(frame),
      ...(io.capabilities.maxFrameBytes === undefined
        ? {}
        : { maxFrameBytes: io.capabilities.maxFrameBytes }),
      ...datagramOption(io),
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let welcome: WelcomeMessage;
    let keyIndex = 0;
    try {
      await opening.handshake(hello, HELLO_SID);
      const first = await Promise.race([
        iterator.next(),
        new Promise<"timeout">((resolve) => {
          timer = setTimeout(() => resolve("timeout"), HELLO_TIMEOUT_MS);
        }),
      ]);
      clearTimeout(timer);
      if (first === "timeout" || first.done === true) {
        await closeQuietly(io);
        return {
          kind: "refused",
          detail:
            first === "timeout"
              ? `no welcome within ${HELLO_TIMEOUT_MS}ms`
              : "the worker closed the channel before its welcome",
        };
      }
      const opened = await opening.receiveHandshake(first.value, nonce);
      if (!opened.ok) {
        await closeQuietly(io, "SIGNATURE_INVALID");
        return {
          kind: "refused",
          detail: `the welcome does not verify (${opened.detail}): the two sides do not share the key`,
        };
      }
      if (opened.message.op === "close") {
        // A signed refusal in the welcome's place: a stream binding has no
        // close reason of its own, so the worker says why in a frame.
        const code =
          typeof opened.message.code === "string"
            ? opened.message.code
            : "REFUSED";
        await closeQuietly(io, code);
        return {
          kind: "refused",
          code,
          detail: REFUSAL_MEANINGS[code] ?? `a signed refusal, ${code}`,
        };
      }
      const parsed = parseRemoteMessage(opened.message);
      if (
        !parsed.ok ||
        parsed.value.op !== "welcome" ||
        parsed.value.role !== "gateway" ||
        !PROTOCOLS.includes(parsed.value.protocol)
      ) {
        await closeQuietly(io, "VALIDATION");
        return {
          kind: "refused",
          detail: "the first frame back is not a listening worker's welcome",
        };
      }
      welcome = parsed.value;
      keyIndex = opened.keyIndex;
      if (welcome.resetToken !== undefined) {
        // Verified with the welcome: a RESET carrying it ends this channel.
        datagramLinkOf(io)?.expectReset?.(
          Uint8Array.fromBase64(welcome.resetToken, { alphabet: "base64url" }),
        );
      }
    } catch (error) {
      clearTimeout(timer);
      await closeQuietly(io);
      return {
        kind: "refused",
        detail: error instanceof Error ? error.message : String(error),
      };
    }
    const seal = binary && welcome.seal === true;
    if (ask && !seal) {
      // Asked for a seal on a path this side cannot vouch for, and not
      // given one: carry nothing in the clear.
      await closeQuietly(io, "VALIDATION");
      return {
        kind: "refused",
        detail:
          "the worker did not seal the session this side asked to seal, on a channel that is not confidential",
      };
    }
    if (welcome.resumeAt !== undefined) {
      resumeAt = welcome.resumeAt;
    }
    const conn: SessionConnection = {
      io,
      label,
      frames: iterator,
      finish: () => {},
      keyIndex,
      seal,
    };
    if (held !== undefined) {
      const resumed = welcome.resumed ?? null;
      if (
        resumed !== null &&
        resumed.sid === held.sid &&
        held.canAttach(resumed.received, seal)
      ) {
        await held.resumeDialled(conn, resumed.received);
        return outcome(held);
      }
      // Not resumed: the worker no longer holds it (or never did). Its
      // outcomes stay with the executor, and the worker asks about them.
      await held.end(false, undefined, "the worker did not resume the session");
      if (resumed !== null) {
        await closeQuietly(io, "VALIDATION");
        return {
          kind: "refused",
          detail: "the welcome resumes a session this side cannot",
        };
      }
    }
    if (options?.fresh === false) {
      await closeQuietly(io, "DRAINING");
      return { kind: "ended", code: "DRAINING" };
    }
    const session = new SessionState(
      core,
      undefined,
      label,
      register,
      unregister,
    );
    state = session;
    await session.startDialled(
      conn,
      welcome,
      // The dialler's nonce comes first: here, the executor's.
      sessionId(nonce, welcome.nonce),
    );
    return outcome(session);
  };

  return {
    get held() {
      return heldState() !== undefined && !state!.attached;
    },
    get connected() {
      return heldState()?.attached === true;
    },
    get resumeAt() {
      return resumeAt;
    },
    run,
    abandon: async (reason) => {
      const held = heldState();
      state = undefined;
      await held?.end(false, undefined, reason);
    },
  };
}

/** The channel option of a datagram connection: its link, or nothing on a stream. */
function datagramOption(io: ExecutorSessionIO): { datagram?: DatagramLink } {
  const link = datagramLinkOf(io);
  return link === undefined ? {} : { datagram: link };
}
