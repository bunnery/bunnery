import type { JsonObject, JsonValue } from "@bunnery/contract";
import type { EventName, JobsApiMode } from "../constants";
import type {
  EventWire,
  JobsApiAckMessage,
  JobsApiAckRejection,
  JobsApiClientMessage,
  JobsApiErrorMessage,
  JobsApiEventMessage,
  JobsApiGapMessage,
  JobsApiGapReason,
  JobsApiHeartbeatMessage,
  JobsApiHelloMessage,
  JobsApiPongMessage,
  JobsApiServerMessage,
  JobsApiWsErrorCode,
} from "../ws";
import { parseJson } from "@bunnery/contract";
import type { JobsLiveEncryptor } from "./encrypted";
import {
  JOBS_API_WS_CLOSE,
  JOBS_API_WS_ENCRYPTED_SUBPROTOCOL,
  JOBS_API_WS_MAX_CHANNELS_PER_FRAME,
  JOBS_API_WS_SUBPROTOCOL,
} from "../constants";
import { encryptedSocketFactory, ENCRYPTION_OUTDATED } from "./encrypted";

/**
 * The live-events socket client behind `connectJobsLive()`: one connection,
 * shared by every subscription through refcounted holds. Framework-free.
 *
 * Wire rules it keeps:
 * - offers only the `bun-jobs.v1` subprotocol, or with an `encryptor` only
 *   `bun-jobs.v1.encrypted`, over the encryptor's socket: never a plain
 *   connection then;
 * - refcounts channels and merges holders' event filters, because the server
 *   does neither (a re-subscribe replaces a channel's filter, one unsubscribe
 *   drops it); frames are chunked at 256 channels;
 * - de-duplicates by a bounded set of seen `seq`s, never a maximum, because a
 *   replay may deliver out of order; loss is learned from `gap` frames only;
 * - resumes with `{ epoch, afterSeq }` on reconnect, and turns
 *   `resumed: false` or a new epoch into a gap for the holders; after a drop
 *   mid-way through a resume split over several frames, resumes again from
 *   that resume's position until every resuming frame is acked;
 * - waits on acks without a timeout: broad channels may ack late.
 */

/**
 * Where a live connection stands: `"connecting"` before the first one is
 * up, `"live"` once the server greeted it, `"reconnecting"` after it
 * dropped, `"refused"` once it gave up (until `open()`), `"closed"` after
 * `close()`, or after the first close with `reconnect: false`.
 */
export type JobsLiveState =
  "connecting" | "live" | "reconnecting" | "refused" | "closed";

/**
 * Why a live connection is where it is, as a code an app can word in its own
 * language; `detail` says it in English.
 *
 * - `"closed"`: `close()` was called.
 * - `"no-websocket"`: no socket could be made: no `WebSocket` here, or
 *   `createSocket` or the `url` function threw.
 * - `"refused"`: the upgrade was refused, as far as a client can tell (it
 *   never opened): signed out, no `events.connect` permission, or a plain
 *   client on an encrypted-only socket.
 * - `"encryption-refused"`: the server refused the encrypted first message
 *   (a `1008` close before it answered); `lastClose.reason` says why, for
 *   example `UNKNOWN_KEY` or `WRONG_ROUTE`. Not retried.
 * - `"encryption-broken"`: a message did not open (a `4700` close). It
 *   reconnects, with new keys.
 * - `"encryption-unavailable"`: the server could not load its keys (`1011`),
 *   the client could not load its encryption, or the encryptor is too old
 *   for `sealedPath` or `createSocket`.
 * - `"policy"`: the server closed for a message it refused (`1003`), the
 *   message rate (`1008`) or a message's size (`1009`).
 * - `"unauthorized"`: the session is no longer authorized (`4401`).
 * - `"slow-consumer"`: the connection fell behind the server's events (`4008`).
 * - `"going-away"`: the server is closing or restarting (`1001`).
 * - `"heartbeat-lost"`: nothing arrived in time.
 * - `"events-unavailable"`: live, but the server's event source is down.
 * - `"dropped"`: any other close.
 */
export type JobsLiveReason =
  | "closed"
  | "no-websocket"
  | "refused"
  | "encryption-refused"
  | "encryption-broken"
  | "encryption-unavailable"
  | "policy"
  | "unauthorized"
  | "slow-consumer"
  | "going-away"
  | "heartbeat-lost"
  | "events-unavailable"
  | "dropped";

/** What `snapshot()` returns: a new object only when something changed, so it suits React's `useSyncExternalStore`. */
export interface JobsLiveSnapshot {
  /** Where the connection stands. */
  readonly state: JobsLiveState;
  /** Why, as a code, when not simply live; `null` while live and well, or before the first close. */
  readonly reason: JobsLiveReason | null;
  /** Why, in an English sentence, when not simply live; `null` otherwise. */
  readonly detail: string | null;
  /** When the last event frame arrived, epoch ms; `null` before any. */
  readonly lastEventAt: number | null;
  /** The last close, its code and reason as they arrived; `null` before any. */
  readonly lastClose: {
    /** The close code (`1006` when no close frame arrived). */
    readonly code: number;
    /** The close reason; empty for none. */
    readonly reason: string;
  } | null;
}

/** A handler of a socket's event: a method's type, so a `WebSocket`'s own handlers fit it. */
export type SocketHandler<E> = {
  /** The handler. */
  // eslint-disable-next-line @typescript-eslint/method-signature-style -- a method's parameter is bivariant, which lets a WebSocket's MessageEvent handler fit
  handle(event: E): void;
}["handle"];

/**
 * The part of a `WebSocket` the client uses: what `createSocket` returns.
 * A `WebSocket` is one.
 */
export interface JobsLiveSocket {
  /** `0` connecting, `1` open, `2` closing, `3` closed. */
  readonly readyState: number;
  /** Set to `"arraybuffer"` when the connection is encrypted. */
  binaryType?: string;
  /** Bytes sent but not yet out. */
  readonly bufferedAmount?: number;
  /** Sends a frame: text, or with an encryptor bytes. */
  readonly send: SocketHandler<string | Uint8Array<ArrayBuffer>>;
  /** Closes the connection. */
  readonly close: (code?: number, reason?: string) => void;
  /** Called once open. */
  onopen: SocketHandler<object> | null;
  /** Called per frame: text, or bytes on an encrypted connection. */
  onmessage: SocketHandler<{
    data: string | ArrayBuffer | ArrayBufferView | Blob;
  }> | null;
  /** Called once closed, with the code (`1006` when no close frame arrived). */
  onclose: SocketHandler<{ code: number; reason?: string }> | null;
  /** Called on an error; a close follows. */
  onerror: SocketHandler<object> | null;
}

/** Makes a socket, as `new WebSocket(url, protocols)` does. */
export type JobsLiveSocketFactory = (
  url: string,
  protocols: string[],
) => JobsLiveSocket;

/** Timers and clock, injectable for tests. */
export interface LiveTimers {
  /** Schedules a callback. */
  // eslint-disable-next-line no-restricted-syntax -- an injected timer's handle: the client never reads it, only hands it back to the clearTimeout that made it
  setTimeout: (callback: () => void, ms: number) => unknown;
  /** Cancels one. */
  // eslint-disable-next-line no-restricted-syntax -- an injected timer's handle: the client never reads it, only hands it back to the clearTimeout that made it
  clearTimeout: (handle: unknown) => void;
  /** Epoch ms. */
  now: () => number;
}

/** One holder's interest: what {@link LiveClient.hold} takes. */
export interface LiveHolderSpec {
  /** Channel names exactly as sent (see `jobsLiveChannels`). */
  channels: readonly string[];
  /** Only these event types. Omitted: every type. */
  events?: readonly EventName[];
  /** Called for each event on these channels, once per event, with where it stands. */
  onEvent?: (event: EventWire, at: JobsLivePosition) => void;
  /**
   * The position of the oldest event it was handed and has not passed on
   * yet (an iterator's waiting events), so `position()` stays before it;
   * `undefined` when none waits.
   */
  behind?: () => JobsLivePosition | undefined;
  /** Called when events on these channels may have been missed: refetch. */
  onGap?: (gap: JobsApiGapMessage) => void;
  /** Called with this holder's current rejections whenever they change. */
  onRejected?: (rejected: readonly JobsApiAckRejection[]) => void;
}

/**
 * Where a live connection stands in the server's event stream: an `epoch`
 * (one server instance's run) and the highest `seq` of it. Saved by an app,
 * it is `resumeFrom` of the next `connectJobsLive()`.
 */
export interface JobsLivePosition {
  /** The server instance's epoch, from its `hello`. */
  readonly epoch: string;
  /** The highest `seq` in that epoch that every handler and loop has been handed. */
  readonly seq: number;
}

/** A hold on some channels, until released. */
export interface LiveHold {
  /** Replaces the holder's channels, filter and callbacks. */
  update: (spec: LiveHolderSpec) => void;
  /** Releases the hold; the last holder of a channel unsubscribes it. */
  release: () => void;
  /** The holder's current rejections. */
  rejected: () => readonly JobsApiAckRejection[];
  /** Settles once the server holds the holder's current channels, or refuses one (see `JobsLiveSubscription.ready`). */
  ready: () => Promise<void>;
}

/** Options of {@link LiveClient}: `connectJobsLive()`'s, flattened, with its test seams. */
export interface LiveClientOptions {
  /** The socket URL (`ws:` or `wss:`), or a function giving it at each connection attempt. */
  url: string | (() => string);
  /** Makes the socket underneath, the encrypted one's included. Defaults to `new WebSocket(url, protocols)`. */
  createSocket?: JobsLiveSocketFactory;
  /**
   * Encrypts the connection. The client then offers only
   * `bun-jobs.v1.encrypted`, over the encryptor's own socket, and never
   * connects in plain text. Default: none, a plain `WebSocket`.
   */
  encryptor?: JobsLiveEncryptor;
  /** With an encryptor: the path and query sealed in place of the URL's. */
  sealedPath?: string;
  /** Whether to reconnect after a close. Defaults to `true`. */
  reconnect?: boolean;
  /** Timers and clock. Defaults to the global ones and `Date.now`. */
  timers?: LiveTimers;
  /** A number in `[0, 1)`, for backoff jitter. Defaults to `Math.random`. */
  random?: () => number;
  /** The heartbeat interval before `hello` says (`meta.websocket.heartbeatMs`). Defaults to 25 000 ms. */
  heartbeatMs?: number;
  /** Extra wait on top of two heartbeats before the connection counts as lost. Defaults to 5 000 ms. */
  heartbeatSlackMs?: number;
  /** When heartbeats are off (`0`), how long idle before a `ping`. Defaults to 25 000 ms. */
  pingIntervalMs?: number;
  /** First reconnect delay, before jitter. Defaults to 500 ms. */
  backoffInitialMs?: number;
  /** Longest reconnect delay. Defaults to 30 000 ms. */
  backoffMaxMs?: number;
  /** Reconnects after a protocol, size or rate-limit close (1003/1009/1008) before giving up. Defaults to 3. */
  maxPolicyRetries?: number;
  /** Retries of a connection that never opened, before the first ever open, before giving up (a refused upgrade). Defaults to 2. */
  maxRefusedRetries?: number;
  /** How long a connection must stay up for the policy-close count to reset. Defaults to 60 000 ms. */
  stableAfterMs?: number;
  /** Client-side send budget per second, under the server's 20. Defaults to 10. */
  messagesPerSecond?: number;
  /** How long to hold frames back after a `RATE_LIMITED` error. Defaults to 2 000 ms. */
  rateLimitPauseMs?: number;
  /** Most seen `seq`s remembered for de-duplication. Defaults to 2 048. */
  seenLimit?: number;
  /** A position from an earlier `position()`: the first connection resumes after it. */
  resumeFrom?: JobsLivePosition;
  /** Largest subscribe frame, in characters, below the server's 16 KiB default. Defaults to 12 000. */
  maxFrameChars?: number;
  /**
   * Told of every authorization failure the socket reports: `401` for the
   * `UNAUTHORIZED` close (4401, reserved by protocol 1) and the status of each
   * refused channel in an ack and of each `error` frame that carries 401 or
   * 403. The client handles the failure as before either way; this is how the
   * app's `unauthorized` hears of it. A refused upgrade is not reported: a
   * browser cannot see its status (the app's HTTP reads see the same
   * failure). Defaults to doing nothing.
   */
  onAuthFailure?: (status: 401 | 403) => void;
}

/** A registered holder. */
interface Holder {
  /** Its current spec. */
  spec: LiveHolderSpec;
  /** Its event filter as a set, or `undefined` for every type. */
  filter: ReadonlySet<EventName> | undefined;
  /** The rejections last reported to it, by channel. */
  rejected: JobsApiAckRejection[];
  /** Its `ready` for its current channels and filter. */
  ready: Ready;
}

/** A holder's `ready` promise and how to settle it. */
interface Ready {
  /** The promise handed out; a rejection is marked handled, so one nobody reads goes unreported. */
  promise: Promise<void>;
  /** Resolves it. */
  resolve: () => void;
  /** Rejects it. */
  reject: (error: Error) => void;
  /** Whether it settled. */
  settled: boolean;
}

/** A pending {@link Ready}. */
function newReady(): Ready {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  // An app that never reads `ready` must not see an unhandled rejection.
  promise.catch(() => {});
  const ready: Ready = {
    promise,
    settled: false,
    resolve: () => {
      ready.settled = true;
      resolve();
    },
    reject: (error) => {
      ready.settled = true;
      reject(error);
    },
  };
  return ready;
}

/** What this connection has asked the server for, per channel as sent. */
interface SentChannel {
  /** The filter key it was subscribed with (`*` = every type). */
  filter: string;
  /** Whether the server refused it (it holds nothing). */
  rejected: boolean;
}

/** A frame awaiting its ack or error. */
interface Pending {
  /** Its operation. */
  op: "subscribe" | "unsubscribe";
  /** The channels it named, as sent. */
  channels: string[];
  /** The filter key of a subscribe. */
  filter: string;
  /**
   * A resuming subscribe that was not the resume's first frame. Servers
   * before @bunnery/jobs #55 skipped, in a replay, events an earlier frame's
   * replay had sent, so an event matching channels of both reached only the
   * first frame's channels while the ack still said `resumed: true`. The
   * server now replays each frame's channels in full (#55); its holders are
   * still told of a gap, as a belt-and-braces: a refetch costs little, and
   * an older server may be on the other end.
   */
  splitResume?: true;
  /** Whether it carried `resume` (see `LiveClient.#resuming`). */
  resuming?: true;
}

/** Filter key meaning "every type". */
const ALL = "*";

/** `WebSocket.OPEN`. */
const OPEN = 1;

/** The client's own close code for a lost heartbeat (3000–4999 are free for applications). */
const HEARTBEAT_LOST = 4000;

/** The status detail while the server's event source is down. */
const EVENTS_UNAVAILABLE = "The server's event source is unavailable; retrying";

/** Makes a plain socket with the global `WebSocket`. */
const plainSocket: JobsLiveSocketFactory = (url, protocols) =>
  new WebSocket(url, protocols);

/** `http:` and `https:` become `ws:` and `wss:`; anything but the four is refused. */
export function socketUrl(url: string): string {
  const parsed = new URL(url);
  switch (parsed.protocol) {
    case "ws:":
    case "wss:":
      return url;
    case "http:":
    case "https:":
      parsed.protocol = parsed.protocol === "https:" ? "wss:" : "ws:";
      return parsed.toString();
    default:
      throw new TypeError(
        `the live-events URL must be ws:, wss:, http: or https:, not ${parsed.protocol}`,
      );
  }
}

/** Default timers. */
const DEFAULT_TIMERS: LiveTimers = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) =>
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- an injected timer's handle: the client never reads it, only hands it back to the clearTimeout that made it
    globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
};

/** Whether this runtime has a `WebSocket` constructor. */
function hasWebSocket(): boolean {
  return (
    "WebSocket" in globalThis && typeof globalThis.WebSocket === "function"
  );
}

/** The filter key of a holder filter. */
function filterKey(filter: ReadonlySet<string> | undefined): string {
  return filter === undefined ? ALL : [...filter].sort().join(",");
}

/** Close codes that mean "you sent something wrong": reconnect a few times only. */
const POLICY_CLOSES: ReadonlySet<number> = new Set([
  JOBS_API_WS_CLOSE.UNSUPPORTED_DATA,
  JOBS_API_WS_CLOSE.POLICY,
  JOBS_API_WS_CLOSE.TOO_BIG,
]);

/** The server's close codes of an encrypted socket. */
const { ENCRYPTION_BROKEN, ENCRYPTION_UNAVAILABLE } = JOBS_API_WS_CLOSE;

/** What an encryption close means, or `undefined` for one that is not about the encryption. */
function encryptionReason(
  code: number,
  reason: string | undefined,
): JobsLiveReason | undefined {
  if (code === ENCRYPTION_BROKEN) return "encryption-broken";
  if (code === ENCRYPTION_UNAVAILABLE || reason === "ENCRYPTION_UNAVAILABLE")
    return "encryption-unavailable";
  return undefined;
}

/** Words for a policy close, as a refusal detail. */
function policyDetail(code: number): string {
  switch (code) {
    case JOBS_API_WS_CLOSE.POLICY:
      return "The server closed the live-events socket for exceeding its message rate";
    case JOBS_API_WS_CLOSE.TOO_BIG:
      return "The server closed the live-events socket: a message was too large";
    default:
      return "The server closed the live-events socket: it refused a message";
  }
}

/** The live-events client. See the module comment. */
export class LiveClient {
  /** Options, defaults applied. */
  readonly #options: Required<
    Omit<
      LiveClientOptions,
      "url" | "createSocket" | "encryptor" | "sealedPath" | "resumeFrom"
    >
  > & {
    url: LiveClientOptions["url"];
    createSocket: JobsLiveSocketFactory | undefined;
  };
  /** The encryptor's sockets, when the connection is encrypted. */
  readonly #encrypted: JobsLiveSocketFactory | undefined;

  /** Snapshot listeners. */
  readonly #listeners = new Set<() => void>();
  /** The current snapshot. */
  #snapshot: JobsLiveSnapshot = {
    state: "closed",
    reason: null,
    detail: null,
    lastEventAt: null,
    lastClose: null,
  };

  /** Registered holders. */
  readonly #holders = new Set<Holder>();
  /** The last rejection per channel as sent (this connection). */
  readonly #rejections = new Map<string, JobsApiAckRejection>();
  /** Canonical name → the names sent for it, learned from acks. */
  readonly #rawByKey = new Map<string, Set<string>>();

  /** Whether started (and not stopped). */
  #running = false;
  /** The socket, while one exists. */
  #socket: JobsLiveSocket | undefined;
  /** Bumped per connection, so a stale socket's callbacks are ignored. */
  #generation = 0;
  /** Whether the current socket opened. */
  #opened = false;
  /** When the current socket received `hello`. */
  #liveSince: number | undefined;
  /** Whether any socket ever opened. */
  #everOpened = false;
  /** Consecutive reconnects since the last `hello`. */
  #attempt = 0;
  /** Connections that never opened, before the first ever open. */
  #refusedAttempts = 0;
  /** Policy closes (1003/1008/1009) since the last stable connection. */
  #policyCloses = 0;
  /** The reconnect timer. */
  #reconnectTimer: (() => void) | undefined;
  /** The heartbeat watchdog. */
  #watchdog: (() => void) | undefined;
  /** Heartbeat interval in effect. */
  #heartbeatMs: number;

  /** The epoch last seen. */
  #epoch: string | undefined;
  /** The highest `seq` seen in the epoch (for `afterSeq` only, never for loss or dedupe). */
  #lastSeq = 0;
  /** Seen `seq`s → the holders each was delivered to. Bounded; insertion order is age. */
  readonly #seen = new Map<number, Set<Holder>>();
  /** Resume to send with the first subscribes after `hello`. */
  #resume: { epoch: string; afterSeq: number } | undefined;
  /**
   * The resume last sent, while any of its subscribe frames is unacked. A
   * later frame's replay can carry `seq`s below ones an earlier frame's
   * replay already delivered, so the highest `seq` seen is not a safe
   * position until every resuming frame is acked: a reconnect before then
   * resumes from this same position (@bunnery/jobs #55). Survives teardown.
   */
  #resuming:
    | {
        /** The position that resume used. */
        resume: { epoch: string; afterSeq: number };
        /** Ids of its subscribe frames not yet acked (this connection's). */
        unacked: Set<string>;
      }
    | undefined;

  /** A gap to announce to every holder once live again (after a 4008 close). */
  #pendingGap: JobsApiGapMessage["reason"] | undefined;
  /**
   * An `epoch-changed` gap held until the new server has answered every
   * subscribe (an ack, or an error frame): a new instance follows the driver only from its first
   * subscription and replays nothing of an older epoch, so a gap announced at
   * its hello would come before events it never sends. Kept across a drop
   * before the acks; a later epoch change replaces it.
   */
  #epochGap: JobsApiGapMessage | undefined;
  /** Set by `resumed: false`: the server's gap right after it was already announced. */
  #swallowGap = false;

  /** What this connection has asked for. */
  readonly #sent = new Map<string, SentChannel>();
  /** Frames awaiting an answer, by id. */
  readonly #pending = new Map<string, Pending>();
  /** Frames waiting for send budget. */
  #outbox: JobsApiClientMessage[] = [];
  /** Send tokens left. */
  #tokens: number;
  /** When tokens were last refilled. */
  #refilledAt: number;
  /** No frame is sent before this. */
  #pausedUntil = 0;
  /** The pump timer. */
  #pumpTimer: (() => void) | undefined;
  /** Whether a reconcile is scheduled. */
  #flushScheduled = false;
  /** Retry timer after an `EVENTS_UNAVAILABLE`. */
  #retryFlushTimer: (() => void) | undefined;
  /** Frame id counter. */
  #nextId = 0;
  /** The event types of each filter key the last {@link #desired} produced. */
  readonly #filterEvents = new Map<string, readonly EventName[]>();

  constructor(
    /** See {@link LiveClientOptions}. */
    options: LiveClientOptions,
  ) {
    this.#options = {
      url: options.url,
      createSocket: options.createSocket,
      reconnect: options.reconnect ?? true,
      timers: options.timers ?? DEFAULT_TIMERS,
      random: options.random ?? Math.random,
      heartbeatMs: options.heartbeatMs ?? 25_000,
      heartbeatSlackMs: options.heartbeatSlackMs ?? 5_000,
      pingIntervalMs: options.pingIntervalMs ?? 25_000,
      backoffInitialMs: options.backoffInitialMs ?? 500,
      backoffMaxMs: options.backoffMaxMs ?? 30_000,
      maxPolicyRetries: options.maxPolicyRetries ?? 3,
      maxRefusedRetries: options.maxRefusedRetries ?? 2,
      stableAfterMs: options.stableAfterMs ?? 60_000,
      messagesPerSecond: options.messagesPerSecond ?? 10,
      rateLimitPauseMs: options.rateLimitPauseMs ?? 2_000,
      seenLimit: options.seenLimit ?? 2_048,
      maxFrameChars: options.maxFrameChars ?? 12_000,
      onAuthFailure: options.onAuthFailure ?? (() => {}),
    };
    this.#encrypted =
      options.encryptor === undefined
        ? undefined
        : encryptedSocketFactory(options.encryptor, {
            sealedPath: options.sealedPath,
            createSocket: options.createSocket,
          });
    if (options.resumeFrom) {
      // The first hello then resumes (same epoch) or reports epoch-changed.
      this.#epoch = options.resumeFrom.epoch;
      this.#lastSeq = options.resumeFrom.seq;
    }
    this.#heartbeatMs = this.#options.heartbeatMs;
    this.#tokens = this.#options.messagesPerSecond * 2;
    this.#refilledAt = this.#options.timers.now();
  }

  /* ---------------------------------------------------------------- *
   * Status
   * ---------------------------------------------------------------- */

  /** Listens for snapshot changes (for `useSyncExternalStore`). */
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /** The current status; the same object until something changes. */
  getSnapshot = (): JobsLiveSnapshot => this.#snapshot;

  /**
   * The epoch and the highest `seq` every holder has been handed: before
   * the oldest event a holder still holds back, and in that event's epoch
   * when it is an older one. `undefined` before the first `hello` (or
   * `resumeFrom`).
   */
  position = (): JobsLivePosition | undefined => {
    if (this.#epoch === undefined) return undefined;
    let seq = this.#lastSeq;
    for (const holder of this.#holders) {
      const behind = holder.spec.behind?.();
      if (behind === undefined) continue;
      if (behind.epoch !== this.#epoch)
        return { epoch: behind.epoch, seq: Math.max(0, behind.seq - 1) };
      seq = Math.min(seq, behind.seq - 1);
    }
    return { epoch: this.#epoch, seq: Math.max(0, seq) };
  };

  /** The `hello`'s session id, while connected. */
  sessionId: string | undefined;

  /** Updates the snapshot and notifies, when anything changed. */
  #setSnapshot(patch: Partial<JobsLiveSnapshot>): void {
    const current = this.#snapshot;
    // One fixed shape, built in place rather than spread.
    const next: JobsLiveSnapshot = {
      state: patch.state ?? current.state,
      reason: patch.reason === undefined ? current.reason : patch.reason,
      detail: patch.detail === undefined ? current.detail : patch.detail,
      lastEventAt:
        patch.lastEventAt === undefined
          ? current.lastEventAt
          : patch.lastEventAt,
      lastClose:
        patch.lastClose === undefined ? current.lastClose : patch.lastClose,
    };
    if (
      next.state === current.state &&
      next.reason === current.reason &&
      next.detail === current.detail &&
      next.lastEventAt === current.lastEventAt &&
      next.lastClose === current.lastClose
    ) {
      return;
    }
    this.#snapshot = next;
    if (
      next.state !== current.state &&
      (next.state === "refused" ||
        (next.state === "closed" && next.reason !== null))
    ) {
      this.#abandonReady(next.reason);
    }
    for (const listener of [...this.#listeners]) {
      listener();
    }
  }

  /* ---------------------------------------------------------------- *
   * Lifecycle
   * ---------------------------------------------------------------- */

  /** Connects, and keeps reconnecting until {@link stop}. Idempotent; restartable. */
  start(): void {
    if (this.#running) {
      return;
    }
    this.#running = true;
    this.#attempt = 0;
    this.#refusedAttempts = 0;
    this.#policyCloses = 0;
    this.#setSnapshot({
      state: this.#everOpened ? "reconnecting" : "connecting",
      reason: null,
      detail: null,
    });
    this.#connect();
  }

  /** Closes the socket and stops reconnecting. Holders stay registered. */
  stop(): void {
    if (!this.#running) {
      return;
    }
    this.#running = false;
    this.#reconnectTimer?.();
    this.#reconnectTimer = undefined;
    this.#teardown(JOBS_API_WS_CLOSE.NORMAL, "client stopped");
    this.#setSnapshot({ state: "closed", reason: "closed", detail: null });
  }

  /** The timers. */
  get #timers(): LiveTimers {
    return this.#options.timers;
  }

  /** Schedules `callback` after `ms` on the timers; returns what cancels it. */
  #schedule(callback: () => void, ms: number): () => void {
    const timers = this.#timers;
    const handle = timers.setTimeout(callback, ms);
    return () => timers.clearTimeout(handle);
  }

  /** Opens a socket. */
  #connect(): void {
    this.#reconnectTimer = undefined;
    if (!this.#running) {
      return;
    }
    // With an encryptor, its socket only: a plain one is never made.
    const make = this.#encrypted ?? this.#options.createSocket ?? plainSocket;
    if (make === plainSocket && !hasWebSocket()) {
      this.#refuse("This browser has no WebSocket support", "no-websocket");
      return;
    }
    const generation = ++this.#generation;
    this.#opened = false;
    let socket: JobsLiveSocket;
    try {
      const url = socketUrl(
        typeof this.#options.url === "function"
          ? this.#options.url()
          : this.#options.url,
      );
      socket = make(url, [
        this.#encrypted === undefined
          ? JOBS_API_WS_SUBPROTOCOL
          : JOBS_API_WS_ENCRYPTED_SUBPROTOCOL,
      ]);
    } catch (error) {
      this.#refuse(
        `The live-events socket could not be created: ${error instanceof Error ? error.message : String(error)}`,
        "no-websocket",
      );
      return;
    }
    this.#socket = socket;
    const current = () => generation === this.#generation;
    socket.onopen = () => {
      if (current()) {
        this.#onOpen();
      }
    };
    socket.onmessage = (event) => {
      if (current()) {
        this.#onMessage(event.data);
      }
    };
    socket.onclose = (event) => {
      if (current()) {
        this.#onClose(event.code, event.reason);
      }
    };
    socket.onerror = () => {
      // A close follows; it decides what to do.
    };
  }

  /** Detaches and closes the socket, and forgets this connection's state. */
  #teardown(code: number, reason: string): void {
    this.#generation++;
    const socket = this.#socket;
    this.#socket = undefined;
    this.sessionId = undefined;
    this.#liveSince = undefined;
    this.#watchdog?.();
    this.#watchdog = undefined;
    this.#pumpTimer?.();
    this.#pumpTimer = undefined;
    this.#retryFlushTimer?.();
    this.#retryFlushTimer = undefined;
    this.#sent.clear();
    this.#pending.clear();
    this.#outbox = [];
    this.#resume = undefined;
    this.#swallowGap = false;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onclose = null;
      socket.onerror = null;
      try {
        socket.close(code, reason);
      } catch {
        // Already closed.
      }
    }
  }

  /** Gives up: no more retries until restarted. */
  #refuse(detail: string, reason: JobsLiveReason): void {
    this.#running = false;
    this.#teardown(JOBS_API_WS_CLOSE.NORMAL, "refused");
    this.#setSnapshot({ state: "refused", reason, detail });
  }

  /** Ends after a close, with `reconnect: false`. */
  #end(detail: string, reason: JobsLiveReason): void {
    this.#running = false;
    this.#setSnapshot({ state: "closed", reason, detail });
  }

  /** The socket opened. */
  #onOpen(): void {
    this.#opened = true;
    this.#everOpened = true;
    this.#armWatchdog();
  }

  /**
   * The socket closed, with its reason when it gave one; or, with `arrived`
   * false, the client gave up on it (a lost heartbeat).
   */
  #onClose(code: number, reason?: string, arrived = true): void {
    const opened = this.#opened;
    const stable =
      this.#liveSince !== undefined &&
      this.#timers.now() - this.#liveSince >= this.#options.stableAfterMs;
    this.#teardown(code, "closed");
    if (arrived) {
      this.#setSnapshot({ lastClose: { code, reason: reason ?? "" } });
    }
    if (!this.#running) {
      return;
    }
    if (stable) {
      this.#policyCloses = 0;
    }
    const encrypted = this.#encrypted !== undefined;

    if (encrypted && reason === ENCRYPTION_OUTDATED) {
      this.#refuse(
        "The encryptor is too old for sealedPath or createSocket: update @bunnery/encryption",
        "encryption-unavailable",
      );
      return;
    }
    if (encrypted && !opened && code === JOBS_API_WS_CLOSE.POLICY) {
      // The server refused the hello: asking again gets the same answer.
      this.#refuse(
        `The server refused the encrypted live-events socket${reason ? ` (${reason})` : ""}. Check that the page has the server's public key, that you are signed in and hold the events.connect permission`,
        "encryption-refused",
      );
      return;
    }
    const encryption = encrypted ? encryptionReason(code, reason) : undefined;

    if (!opened && !this.#everOpened) {
      // Nothing ever opened: a browser sees a refused upgrade (401, 403,
      // 429, 404) only as this. Retry a little, then stop.
      this.#refusedAttempts++;
      if (this.#refusedAttempts > this.#options.maxRefusedRetries) {
        this.#refuse(
          encrypted
            ? `The server refused the encrypted live-events socket${reason ? ` (${reason})` : ""}. Check that the page has the server's public key, that you are signed in and hold the events.connect permission`
            : "The server refused the live-events socket. Check that you are signed in and hold the events.connect permission",
          encryption ?? "refused",
        );
        return;
      }
      this.#reconnectOrEnd(
        "The live-events socket could not connect; retrying",
        encryption ?? "refused",
      );
      return;
    }

    if (encryption === "encryption-broken") {
      this.#reconnectOrEnd(
        "The encrypted connection broke; reconnecting with new keys",
        encryption,
      );
      return;
    }
    if (encryption === "encryption-unavailable") {
      this.#reconnectOrEnd(
        "The server could not load its encryption keys; reconnecting",
        encryption,
      );
      return;
    }
    if (POLICY_CLOSES.has(code)) {
      this.#policyCloses++;
      if (this.#policyCloses > this.#options.maxPolicyRetries) {
        this.#refuse(policyDetail(code), "policy");
        return;
      }
      this.#reconnectOrEnd(`${policyDetail(code)}; reconnecting`, "policy");
      return;
    }
    if (code === JOBS_API_WS_CLOSE.UNAUTHORIZED) {
      this.#refuse(
        "The live-events session is no longer authorized",
        "unauthorized",
      );
      this.#options.onAuthFailure(401);
      return;
    }
    if (code === JOBS_API_WS_CLOSE.SLOW_CONSUMER) {
      this.#pendingGap = "slow-consumer";
      this.#reconnectOrEnd(
        "The connection fell behind the server's events; reconnecting",
        "slow-consumer",
      );
      return;
    }
    if (code === JOBS_API_WS_CLOSE.GOING_AWAY) {
      this.#reconnectOrEnd(
        "The server is restarting; reconnecting",
        "going-away",
      );
      return;
    }
    if (code === HEARTBEAT_LOST && !arrived) {
      this.#reconnectOrEnd(
        "The connection went quiet; reconnecting",
        "heartbeat-lost",
      );
      return;
    }
    this.#reconnectOrEnd("The connection dropped; reconnecting", "dropped");
  }

  /** Reconnects, or with `reconnect: false` ends, saying why. */
  #reconnectOrEnd(detail: string, reason: JobsLiveReason): void {
    if (this.#options.reconnect) {
      this.#scheduleReconnect(detail, reason);
      return;
    }
    // "…; reconnecting" no longer holds.
    this.#end(detail.replace(/; (?:reconnecting|retrying).*$/, ""), reason);
  }

  /** The delay before reconnect attempt `attempt` (0-based): exponential, half-jittered. */
  backoffDelay(attempt: number): number {
    const { backoffInitialMs, backoffMaxMs, random } = this.#options;
    const ceiling = Math.min(backoffMaxMs, backoffInitialMs * 2 ** attempt);
    return Math.round(ceiling / 2 + (ceiling / 2) * random());
  }

  /** Schedules the next connection attempt. */
  #scheduleReconnect(detail: string, reason: JobsLiveReason): void {
    const delay = this.backoffDelay(this.#attempt);
    this.#attempt++;
    this.#setSnapshot({
      state: this.#everOpened ? "reconnecting" : "connecting",
      reason,
      detail,
    });
    this.#reconnectTimer?.();
    this.#reconnectTimer = this.#schedule(() => this.#connect(), delay);
  }

  /** (Re)arms the silence watchdog: any frame proves the connection. */
  #armWatchdog(): void {
    this.#watchdog?.();
    const { heartbeatSlackMs, pingIntervalMs } = this.#options;
    if (this.#heartbeatMs > 0) {
      this.#watchdog = this.#schedule(
        () => this.#lost(),
        this.#heartbeatMs * 2 + heartbeatSlackMs,
      );
      return;
    }
    // No heartbeats: ping when idle, and give up if even that goes unanswered.
    this.#watchdog = this.#schedule(() => {
      this.#send({ op: "ping", id: this.#id() });
      this.#watchdog = this.#schedule(
        () => this.#lost(),
        pingIntervalMs + heartbeatSlackMs,
      );
    }, pingIntervalMs);
  }

  /** Nothing arrived in time: drop the connection and reconnect. */
  #lost(): void {
    this.#onClose(HEARTBEAT_LOST, undefined, false);
  }

  /* ---------------------------------------------------------------- *
   * Holders
   * ---------------------------------------------------------------- */

  /** Holds channels until the returned hold is released. */
  hold(spec: LiveHolderSpec): LiveHold {
    const holder: Holder = {
      spec,
      filter: spec.events ? new Set(spec.events) : undefined,
      rejected: [],
      ready: newReady(),
    };
    this.#holders.add(holder);
    this.#refreshRejected(holder);
    this.#settleReady(holder);
    this.#scheduleFlush();
    let released = false;
    return {
      update: (next) => {
        if (released) {
          return;
        }
        const before = holder.spec;
        holder.spec = next;
        holder.filter = next.events ? new Set(next.events) : undefined;
        if (
          before.channels.join("\n") !== next.channels.join("\n") ||
          filterKey(before.events ? new Set(before.events) : undefined) !==
            filterKey(holder.filter)
        ) {
          if (holder.ready.settled) {
            holder.ready = newReady();
          }
          this.#refreshRejected(holder);
          this.#settleReady(holder);
          this.#scheduleFlush();
        }
      },
      release: () => {
        if (released) {
          return;
        }
        released = true;
        this.#holders.delete(holder);
        for (const delivered of this.#seen.values()) {
          delivered.delete(holder);
        }
        this.#scheduleFlush();
      },
      rejected: () => holder.rejected,
      ready: () => holder.ready.promise,
    };
  }

  /** How many holders hold each channel (for tests and diagnostics). */
  holdCounts(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const holder of this.#holders) {
      for (const channel of new Set(holder.spec.channels)) {
        counts.set(channel, (counts.get(channel) ?? 0) + 1);
      }
    }
    return counts;
  }

  /** The merged filter each held channel needs (`*` = every type). */
  #desired(): Map<string, string> {
    const merged = new Map<string, Set<EventName> | undefined>();
    for (const holder of this.#holders) {
      for (const channel of holder.spec.channels) {
        if (!merged.has(channel)) {
          merged.set(
            channel,
            holder.filter ? new Set(holder.filter) : undefined,
          );
          continue;
        }
        const current = merged.get(channel);
        if (current === undefined) {
          continue;
        }
        if (holder.filter === undefined) {
          merged.set(channel, undefined);
        } else {
          for (const type of holder.filter) {
            current.add(type);
          }
        }
      }
    }
    const desired = new Map<string, string>();
    this.#filterEvents.clear();
    for (const [channel, filter] of merged) {
      const key = filterKey(filter);
      desired.set(channel, key);
      if (filter !== undefined && !this.#filterEvents.has(key)) {
        this.#filterEvents.set(key, [...filter].sort());
      }
    }
    return desired;
  }

  /** Reconciles on the next microtask, so one render's holds share frames. */
  #scheduleFlush(): void {
    if (this.#flushScheduled) {
      return;
    }
    this.#flushScheduled = true;
    queueMicrotask(() => {
      this.#flushScheduled = false;
      this.#flush();
    });
  }

  /** Sends what it takes for the server to hold exactly the desired channels and filters. */
  #flush(): void {
    if (!this.#socket || this.sessionId === undefined) {
      return;
    }
    const desired = this.#desired();
    const groups = new Map<string, string[]>();
    for (const [channel, filter] of desired) {
      if (this.#sent.get(channel)?.filter === filter) {
        continue;
      }
      let group = groups.get(filter);
      if (!group) {
        group = [];
        groups.set(filter, group);
      }
      group.push(channel);
    }
    const leaving: string[] = [];
    for (const [channel, sent] of this.#sent) {
      if (!desired.has(channel)) {
        this.#sent.delete(channel);
        this.#rejections.delete(channel);
        if (!sent.rejected) {
          leaving.push(channel);
        }
      }
    }

    const resume = this.#resume;
    this.#resume = undefined;
    let resumeFrames = 0;
    const resumeIds = new Set<string>();
    for (const [filter, channels] of groups) {
      for (const chunk of this.#chunks(channels)) {
        const id = this.#id();
        for (const channel of chunk) {
          this.#sent.set(channel, { filter, rejected: false });
        }
        this.#pending.set(id, {
          op: "subscribe",
          channels: chunk,
          filter,
          ...(resume && resumeFrames++ > 0 ? { splitResume: true } : {}),
          ...(resume ? { resuming: true } : {}),
        });
        if (resume) {
          resumeIds.add(id);
        }
        this.#send({
          op: "subscribe",
          id,
          channels: chunk,
          ...(filter === ALL
            ? {}
            : { events: [...(this.#filterEvents.get(filter) ?? [])] }),
          ...(resume ? { resume } : {}),
        });
      }
    }
    if (resume) {
      this.#resuming =
        resumeIds.size > 0 ? { resume, unacked: resumeIds } : undefined;
    }
    for (const chunk of this.#chunks(leaving)) {
      const id = this.#id();
      this.#pending.set(id, { op: "unsubscribe", channels: chunk, filter: "" });
      this.#send({ op: "unsubscribe", id, channels: chunk });
    }
    this.#settleAllReady();
  }

  /** Splits channels into frames of at most 256 names and a bounded size. */
  *#chunks(channels: readonly string[]): Generator<string[]> {
    let chunk: string[] = [];
    let chars = 0;
    for (const channel of channels) {
      const size = channel.length * 3 + 4;
      if (
        chunk.length > 0 &&
        (chunk.length >= JOBS_API_WS_MAX_CHANNELS_PER_FRAME ||
          chars + size > this.#options.maxFrameChars)
      ) {
        yield chunk;
        chunk = [];
        chars = 0;
      }
      chunk.push(channel);
      chars += size;
    }
    if (chunk.length > 0) {
      yield chunk;
    }
  }

  /** A fresh frame id. */
  #id(): string {
    this.#nextId++;
    return `c${this.#nextId}`;
  }

  /** The holders holding any of these channels (canonical or as sent). */
  #holdersOf(channels: readonly string[]): Set<Holder> {
    const names = new Set<string>();
    for (const channel of channels) {
      names.add(channel);
      for (const raw of this.#rawByKey.get(channel) ?? []) {
        names.add(raw);
      }
    }
    const holders = new Set<Holder>();
    for (const holder of this.#holders) {
      if (holder.spec.channels.some((channel) => names.has(channel))) {
        holders.add(holder);
      }
    }
    return holders;
  }

  /** Recomputes a holder's rejections, notifying it when they changed. */
  #refreshRejected(holder: Holder): void {
    const next: JobsApiAckRejection[] = [];
    for (const channel of holder.spec.channels) {
      const rejection = this.#rejections.get(channel);
      if (rejection) {
        next.push(rejection);
      }
    }
    const same =
      next.length === holder.rejected.length &&
      next.every((rejection, index) => rejection === holder.rejected[index]);
    if (same) {
      return;
    }
    holder.rejected = next;
    this.#settleReady(holder);
    this.#call(() => holder.spec.onRejected?.(next));
  }

  /**
   * Settles a holder's `ready` when it can: rejected once any of its
   * channels is refused, resolved once the server has acknowledged each of
   * them with a filter that covers the holder's and no frame for it is
   * still unanswered.
   */
  #settleReady(holder: Holder): void {
    const { ready } = holder;
    if (ready.settled) {
      return;
    }
    if (holder.rejected.length > 0) {
      const refused = holder.rejected
        .map((rejection) => `${rejection.channel} (${rejection.code})`)
        .join(", ");
      ready.reject(
        new Error(`the server refused ${refused}`, {
          cause: [...holder.rejected],
        }),
      );
      return;
    }
    const unanswered = new Set<string>();
    for (const pending of this.#pending.values()) {
      if (pending.op === "subscribe") {
        for (const channel of pending.channels) {
          unanswered.add(channel);
        }
      }
    }
    for (const channel of holder.spec.channels) {
      const sent = this.#sent.get(channel);
      if (
        !sent ||
        sent.rejected ||
        unanswered.has(channel) ||
        (sent.filter !== ALL &&
          (holder.filter === undefined ||
            [...holder.filter].some(
              (type) => !sent.filter.split(",").includes(type),
            )))
      ) {
        return;
      }
    }
    ready.resolve();
  }

  /** Settles every holder's `ready` that can be. */
  #settleAllReady(): void {
    for (const holder of this.#holders) {
      this.#settleReady(holder);
    }
  }

  /** Rejects every unsettled `ready`: the client closed or was refused before the server held them. */
  #abandonReady(reason: JobsLiveReason | null): void {
    for (const holder of this.#holders) {
      if (!holder.ready.settled) {
        holder.ready.reject(
          new Error(
            `the live connection ended (${reason ?? "closed"}) before the server held the subscription`,
            { cause: reason },
          ),
        );
      }
    }
  }

  /** Runs a holder callback, so one failing screen cannot break the socket. */
  #call(fn: () => void): void {
    try {
      fn();
    } catch (error) {
      queueMicrotask(() => {
        throw error;
      });
    }
  }

  /** Tells holders that events may have been missed. */
  #gap(holders: Iterable<Holder>, gap: JobsApiGapMessage): void {
    for (const holder of holders) {
      this.#call(() => holder.spec.onGap?.(gap));
    }
  }

  /* ---------------------------------------------------------------- *
   * Sending
   * ---------------------------------------------------------------- */

  /** Queues a frame and sends what the budget allows. */
  #send(frame: JobsApiClientMessage): void {
    this.#outbox.push(frame);
    this.#pump();
  }

  /** Sends queued frames within the budget, scheduling the rest. */
  #pump(): void {
    const socket = this.#socket;
    if (!socket || socket.readyState !== OPEN) {
      return;
    }
    const { messagesPerSecond } = this.#options;
    const now = this.#timers.now();
    this.#tokens = Math.min(
      messagesPerSecond * 2,
      this.#tokens + ((now - this.#refilledAt) * messagesPerSecond) / 1000,
    );
    this.#refilledAt = now;
    while (
      this.#outbox.length > 0 &&
      now >= this.#pausedUntil &&
      this.#tokens >= 1
    ) {
      const frame = this.#outbox.shift()!;
      this.#tokens -= 1;
      try {
        socket.send(JSON.stringify(frame));
      } catch {
        // The close that follows reconnects and resubscribes.
        return;
      }
    }
    if (this.#outbox.length > 0 && this.#pumpTimer === undefined) {
      const wait = Math.max(
        this.#pausedUntil - now,
        Math.ceil(((1 - this.#tokens) * 1000) / messagesPerSecond),
        1,
      );
      this.#pumpTimer = this.#schedule(() => {
        this.#pumpTimer = undefined;
        this.#pump();
      }, wait);
    }
  }

  /* ---------------------------------------------------------------- *
   * Receiving
   * ---------------------------------------------------------------- */

  /** One frame from the server. */
  #onMessage(data: string | ArrayBuffer | ArrayBufferView | Blob): void {
    this.#armWatchdog();
    // Frames are text: bytes never parse to a frame.
    if (typeof data !== "string") {
      return;
    }
    let parsed: JsonValue;
    try {
      parsed = parseJson(data);
    } catch {
      return;
    }
    const frame = readServerFrame(parsed);
    if (frame === undefined) {
      return;
    }
    const swallow = this.#swallowGap;
    this.#swallowGap = false;
    switch (frame.type) {
      case "hello":
        this.#onHello(frame);
        return;
      case "ack":
        this.#onAck(frame);
        return;
      case "event":
        this.#onEvent(frame);
        return;
      case "gap":
        if (swallow && frame.reason !== "slow-consumer") {
          return;
        }
        this.#gap(
          frame.channels ? this.#holdersOf(frame.channels) : this.#holders,
          frame,
        );
        return;
      case "error":
        this.#onError(frame);
        break;
      default:
        // heartbeat, pong: liveness only, which the watchdog already noted.
        break;
    }
  }

  /** The greeting: the connection is usable. */
  #onHello(hello: JobsApiHelloMessage): void {
    this.sessionId = hello.sessionId;
    this.#heartbeatMs = hello.heartbeatMs;
    this.#armWatchdog();
    this.#liveSince = this.#timers.now();
    this.#attempt = 0;
    this.#refusedAttempts = 0;

    if (this.#epoch === undefined) {
      this.#epoch = hello.epoch;
      this.#lastSeq = hello.seq;
    } else if (this.#epoch !== hello.epoch) {
      // A restart or another replica: every seq is meaningless now.
      this.#epoch = hello.epoch;
      this.#lastSeq = hello.seq;
      this.#seen.clear();
      this.#resuming = undefined;
      this.#pendingGap = undefined;
      this.#epochGap = {
        type: "gap",
        epoch: hello.epoch,
        fromSeq: 0,
        toSeq: hello.seq,
        reason: "epoch-changed",
      };
    } else if (this.#holders.size > 0) {
      // An interrupted split resume is resumed from where it started.
      const interrupted =
        this.#resuming?.resume.epoch === this.#epoch
          ? this.#resuming.resume.afterSeq
          : undefined;
      this.#resume = {
        epoch: this.#epoch,
        afterSeq: interrupted ?? this.#lastSeq,
      };
    }

    this.#setSnapshot({ state: "live", reason: null, detail: null });
    if (this.#pendingGap) {
      const reason = this.#pendingGap;
      this.#pendingGap = undefined;
      this.#gap(this.#holders, {
        type: "gap",
        epoch: hello.epoch,
        fromSeq: 0,
        toSeq: hello.seq,
        reason,
      });
    }
    this.#reconnectTimer?.();
    this.#flush();
    this.#announceEpochGap();
  }

  /** Announces a held `epoch-changed` gap once no subscribe awaits its answer. */
  #announceEpochGap(): void {
    const gap = this.#epochGap;
    if (gap === undefined) {
      return;
    }
    for (const pending of this.#pending.values()) {
      if (pending.op === "subscribe") {
        return;
      }
    }
    this.#epochGap = undefined;
    this.#gap(this.#holders, gap);
  }

  /** An answer to a subscribe or unsubscribe. */
  #onAck(ack: JobsApiAckMessage): void {
    const pending = this.#pending.get(ack.id);
    this.#pending.delete(ack.id);
    if (!pending) {
      return;
    }
    if (pending.resuming) {
      this.#settleResumeFrame(ack.id);
    }
    const rejected = ack.rejected ?? [];
    if (pending.op === "unsubscribe") {
      for (const key of ack.channels) {
        const raws = this.#rawByKey.get(key);
        if (raws) {
          for (const raw of pending.channels) {
            raws.delete(raw);
          }
          if (raws.size === 0) {
            this.#rawByKey.delete(key);
          }
        }
      }
      return;
    }

    // Canonical names: the accepted names, in order, are the sent ones
    // less the rejected ones (the server echoes each rejected raw string).
    const refused = new Set(rejected.map((rejection) => rejection.channel));
    const accepted = pending.channels.filter((raw) => !refused.has(raw));
    if (accepted.length === ack.channels.length) {
      accepted.forEach((raw, index) => {
        const key = ack.channels[index];
        if (key !== raw) {
          let raws = this.#rawByKey.get(key);
          if (!raws) {
            raws = new Set();
            this.#rawByKey.set(key, raws);
          }
          raws.add(raw);
        }
      });
    }
    if (accepted.length > 0 && this.#snapshot.detail === EVENTS_UNAVAILABLE) {
      this.#setSnapshot({ reason: null, detail: null });
    }
    let changed = false;
    for (const raw of accepted) {
      if (this.#rejections.delete(raw)) {
        changed = true;
      }
    }
    for (const rejection of rejected) {
      const sent = this.#sent.get(rejection.channel);
      if (sent) {
        sent.rejected = true;
      }
      this.#rejections.set(rejection.channel, rejection);
      changed = true;
    }
    if (changed) {
      for (const holder of this.#holders) {
        this.#refreshRejected(holder);
      }
    }
    this.#announceEpochGap();
    this.#settleAllReady();
    for (const rejection of rejected) {
      this.#reportAuthFailure(rejection.status);
    }

    if (
      ack.channels.length > 0 &&
      (ack.resumed === false || (ack.resumed === true && pending.splitResume))
    ) {
      // After `resumed: false` the server's own gap follows: it is covered here.
      this.#swallowGap = ack.resumed === false;
      this.#gap(this.#holdersOf(ack.channels), {
        type: "gap",
        epoch: this.#epoch ?? "",
        fromSeq: 0,
        toSeq: ack.seq,
        reason: "resume-expired",
        channels: ack.channels,
      });
    }
  }

  /** A resuming subscribe was answered; once all were, the position may advance. */
  #settleResumeFrame(id: string): void {
    const resuming = this.#resuming;
    if (!resuming?.unacked.delete(id)) {
      return;
    }
    if (resuming.unacked.size === 0) {
      this.#resuming = undefined;
    }
  }

  /** An event: de-duplicated by `seq`, delivered once to each holder it concerns. */
  #onEvent(message: JobsApiEventMessage): void {
    if (this.#epoch !== undefined && message.epoch !== this.#epoch) {
      return;
    }
    if (message.seq > this.#lastSeq) {
      this.#lastSeq = message.seq;
    }
    this.#setSnapshot({ lastEventAt: this.#timers.now() });

    let delivered = this.#seen.get(message.seq);
    if (!delivered) {
      delivered = new Set();
      this.#seen.set(message.seq, delivered);
      if (this.#seen.size > this.#options.seenLimit) {
        const oldest = this.#seen.keys().next().value;
        if (oldest !== undefined) {
          this.#seen.delete(oldest);
        }
      }
    }
    const { event } = message;
    const at: JobsLivePosition = { epoch: message.epoch, seq: message.seq };
    for (const holder of this.#holdersOf(message.subscriptions)) {
      if (delivered.has(holder)) {
        continue;
      }
      if (holder.filter && !holder.filter.has(event.type)) {
        continue;
      }
      delivered.add(holder);
      this.#call(() => holder.spec.onEvent?.(event, at));
    }
  }

  /** An `error` frame. */
  #onError(error: JobsApiErrorMessage): void {
    const pending =
      error.id === undefined ? undefined : this.#pending.get(error.id);
    if (error.id !== undefined) {
      this.#pending.delete(error.id);
    }
    if (error.code === "RATE_LIMITED") {
      this.#tokens = 0;
      this.#pausedUntil = this.#timers.now() + this.#options.rateLimitPauseMs;
    }
    if (pending) {
      if (pending.resuming) {
        // Asked again, it goes without `resume`: nothing will replay what
        // its channels missed, so their holders refetch instead.
        this.#settleResumeFrame(error.id!);
        this.#gap(this.#holdersOf(pending.channels), {
          type: "gap",
          epoch: this.#epoch ?? "",
          fromSeq: 0,
          toSeq: this.#lastSeq,
          reason: "resume-expired",
          channels: pending.channels,
        });
      }
      // The frame had no effect: forget what it asked, so the next reconcile asks again.
      if (pending.op === "subscribe") {
        for (const channel of pending.channels) {
          if (this.#sent.get(channel)?.filter === pending.filter) {
            this.#sent.delete(channel);
          }
        }
      } else {
        for (const channel of pending.channels) {
          if (!this.#sent.has(channel)) {
            this.#sent.set(channel, { filter: "", rejected: false });
          }
        }
      }
      if (
        error.code === "RATE_LIMITED" ||
        error.code === "EVENTS_UNAVAILABLE" ||
        error.code === "INTERNAL"
      ) {
        const delay =
          error.code === "RATE_LIMITED"
            ? this.#options.rateLimitPauseMs
            : this.backoffDelay(Math.min(this.#attempt + 3, 10));
        this.#retryFlushTimer?.();
        this.#retryFlushTimer = this.#schedule(() => {
          this.#retryFlushTimer = undefined;
          this.#flush();
        }, delay);
      } else if (pending.op === "subscribe") {
        // A refusal that asking again will not change: report it, do not loop.
        for (const channel of pending.channels) {
          this.#sent.set(channel, { filter: pending.filter, rejected: true });
          this.#rejections.set(channel, {
            channel,
            code: error.code,
            status: error.status,
            detail: error.detail,
          });
        }
        for (const holder of this.#holders) {
          this.#refreshRejected(holder);
        }
      }
    }
    if (error.code === "EVENTS_UNAVAILABLE") {
      this.#setSnapshot({
        reason: "events-unavailable",
        detail: EVENTS_UNAVAILABLE,
      });
    }
    // A refused subscribe is answered too: the gap is not held for its retry.
    this.#announceEpochGap();
    this.#reportAuthFailure(error.status);
  }

  /** Passes a 401 or 403 to `onAuthFailure`, after the failure itself was handled. */
  #reportAuthFailure(status: number | undefined): void {
    if (status === 401 || status === 403) {
      this.#options.onAuthFailure(status);
    }
  }
}

/* ------------------------------------------------------------------ *
 * Reading a server frame
 * ------------------------------------------------------------------ */

/** The socket's error codes, as a table the reader checks a code against. */
const WS_ERROR_CODES: Readonly<Record<JobsApiWsErrorCode, true>> = {
  VALIDATION: true,
  RATE_LIMITED: true,
  MESSAGE_TOO_LARGE: true,
  UNSUPPORTED_DATA: true,
  INVALID_CHANNEL: true,
  CHANNEL_NOT_AVAILABLE: true,
  QUEUE_NOT_FOUND: true,
  RUNNER_NOT_FOUND: true,
  SUBSCRIPTION_LIMIT: true,
  UNAUTHORIZED: true,
  FORBIDDEN: true,
  EVENTS_UNAVAILABLE: true,
  INTERNAL: true,
};

/** The modes a `hello` may name. */
const MODES: Readonly<Record<JobsApiMode, true>> = {
  jobs: true,
  runner: true,
  both: true,
};

/** How a `hello` says events reach the server. */
const EVENT_SOURCES: Readonly<Record<JobsApiHelloMessage["events"], true>> = {
  push: true,
  poll: true,
  local: true,
};

/** Why a `gap` was sent. */
const GAP_REASONS: Readonly<Record<JobsApiGapReason, true>> = {
  "resume-expired": true,
  "epoch-changed": true,
  "slow-consumer": true,
  coalesced: true,
  "queue-discovered": true,
};

/**
 * What an error code this client does not know is read as: `INTERNAL`, a
 * failure on the server's side, which a request answered with it asks again
 * after a backoff and an `ack` records as a refusal.
 */
const UNKNOWN_ERROR_CODE: JobsApiWsErrorCode = "INTERNAL";

/**
 * What a gap reason this client does not know is read as:
 * `resume-expired`, after which every holder of the gap's channels (all of
 * them, when it names none) refetches over HTTP.
 */
const UNKNOWN_GAP_REASON: JobsApiGapReason = "resume-expired";

/** What a mode this client does not know is read as: `both`, every channel. */
const UNKNOWN_MODE: JobsApiMode = "both";

/**
 * What an event source this client does not know is read as: `local`, the
 * narrowest claim (only the server's own process's events).
 */
const UNKNOWN_EVENT_SOURCE: JobsApiHelloMessage["events"] = "local";

/** The subsystems an event comes from. */
const EVENT_KINDS: Readonly<Record<EventWire["kind"], true>> = {
  queue: true,
  runner: true,
  worker: true,
};

/** Whether `value` is one of a table's keys. */
function isKeyOf<TKey extends string>(
  table: Readonly<Record<TKey, true>>,
  value: JsonValue | undefined,
): value is TKey {
  return typeof value === "string" && Object.hasOwn(table, value);
}

/**
 * A frame member that names one of a table's values, read leniently: a
 * string this client does not know (a newer server's value) is read as
 * `fallback`, the known value that asks the least of it, so the frame still
 * settles what it answers. `undefined` when the member is not a string.
 */
function readKey<TKey extends string>(
  table: Readonly<Record<TKey, true>>,
  value: JsonValue | undefined,
  fallback: TKey,
): TKey | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  return isKeyOf(table, value) ? value : fallback;
}

/** Whether a frame member is a JSON object (not an array). */
function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether a frame member is a string. */
function isText(value: JsonValue | undefined): value is string {
  return typeof value === "string";
}

/** Whether a frame member is a finite number. */
function isCount(value: JsonValue | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Whether a frame member is a list of strings. */
function isTexts(value: JsonValue | undefined): value is string[] {
  return Array.isArray(value) && value.every(isText);
}

/**
 * A parsed frame as the server message it is, or `undefined` for anything
 * else: an unknown type, or a member missing or of the wrong type. A frame
 * this client cannot read is dropped, as one that does not parse is.
 */
function readServerFrame(value: JsonValue): JobsApiServerMessage | undefined {
  if (!isObject(value)) {
    return undefined;
  }
  switch (value.type) {
    case "hello":
      return readHello(value);
    case "ack":
      return readAck(value);
    case "event":
      return readEventFrame(value);
    case "gap":
      return readGap(value);
    case "heartbeat":
      return readHeartbeat(value);
    case "pong":
      return readPong(value);
    case "error":
      return readErrorFrame(value);
    default:
      return undefined;
  }
}

/** A `hello` frame. */
function readHello(frame: JsonObject): JobsApiHelloMessage | undefined {
  const { protocol, sessionId, epoch, seq, heartbeatMs } = frame;
  const { maxSubscriptions } = frame;
  const mode = readKey(MODES, frame.mode, UNKNOWN_MODE);
  const events = readKey(EVENT_SOURCES, frame.events, UNKNOWN_EVENT_SOURCE);
  return protocol === 1 &&
    isText(sessionId) &&
    isText(epoch) &&
    isCount(seq) &&
    mode !== undefined &&
    isCount(heartbeatMs) &&
    isCount(maxSubscriptions) &&
    events !== undefined
    ? {
        type: "hello",
        protocol,
        sessionId,
        epoch,
        seq,
        mode,
        heartbeatMs,
        maxSubscriptions,
        events,
      }
    : undefined;
}

/** One refused channel of an `ack`. */
function readRejection(
  value: JsonValue | undefined,
): JobsApiAckRejection | undefined {
  if (!isObject(value)) {
    return undefined;
  }
  const { channel, status, detail } = value;
  const code = readKey(WS_ERROR_CODES, value.code, UNKNOWN_ERROR_CODE);
  return isText(channel) &&
    code !== undefined &&
    isCount(status) &&
    (detail === undefined || isText(detail))
    ? {
        channel,
        code,
        status,
        ...(detail === undefined ? {} : { detail }),
      }
    : undefined;
}

/** An `ack` frame. */
function readAck(frame: JsonObject): JobsApiAckMessage | undefined {
  const { id, op, channels, rejected, resumed, seq } = frame;
  if (
    !isText(id) ||
    (op !== "subscribe" && op !== "unsubscribe") ||
    !isTexts(channels) ||
    !isCount(seq) ||
    (resumed !== undefined && typeof resumed !== "boolean")
  ) {
    return undefined;
  }
  let refused: JobsApiAckRejection[] | undefined;
  if (rejected !== undefined) {
    if (!Array.isArray(rejected)) {
      return undefined;
    }
    refused = [];
    for (const entry of rejected) {
      const rejection = readRejection(entry);
      if (rejection === undefined) {
        return undefined;
      }
      refused.push(rejection);
    }
  }
  return {
    type: "ack",
    id,
    op,
    channels,
    seq,
    ...(refused === undefined ? {} : { rejected: refused }),
    ...(resumed === undefined ? {} : { resumed }),
  };
}

/** An `event` frame. */
function readEventFrame(frame: JsonObject): JobsApiEventMessage | undefined {
  const { seq, epoch, subscriptions, event } = frame;
  if (
    !isCount(seq) ||
    !isText(epoch) ||
    !isTexts(subscriptions) ||
    !isObject(event)
  ) {
    return undefined;
  }
  const { v, target, at, kind, type, id, payload } = event;
  return v === 1 &&
    isText(target) &&
    isCount(at) &&
    isKeyOf(EVENT_KINDS, kind) &&
    isText(type) &&
    (id === undefined || isText(id)) &&
    isObject(payload)
    ? { type: "event", seq, epoch, subscriptions, event: asEventWire(event) }
    : undefined;
}

/**
 * An event whose envelope was checked as an event's: version, target, time,
 * kind, type, id and a payload object.
 */
function asEventWire(event: JsonObject): EventWire {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- an event whose envelope the reader checked: its payload's members are the server's for its type, which this client does not check
  return event as EventWire;
}

/** A `gap` frame. */
function readGap(frame: JsonObject): JobsApiGapMessage | undefined {
  const { epoch, fromSeq, toSeq, channels } = frame;
  const reason = readKey(GAP_REASONS, frame.reason, UNKNOWN_GAP_REASON);
  return isText(epoch) &&
    isCount(fromSeq) &&
    isCount(toSeq) &&
    reason !== undefined &&
    (channels === undefined || isTexts(channels))
    ? {
        type: "gap",
        epoch,
        fromSeq,
        toSeq,
        reason,
        ...(channels === undefined ? {} : { channels }),
      }
    : undefined;
}

/** A `heartbeat` frame. */
function readHeartbeat(frame: JsonObject): JobsApiHeartbeatMessage | undefined {
  const { seq, at } = frame;
  return isCount(seq) && isCount(at)
    ? { type: "heartbeat", seq, at }
    : undefined;
}

/** A `pong` frame. */
function readPong(frame: JsonObject): JobsApiPongMessage | undefined {
  const { id, at } = frame;
  return isText(id) && isCount(at) ? { type: "pong", id, at } : undefined;
}

/** An `error` frame. */
function readErrorFrame(frame: JsonObject): JobsApiErrorMessage | undefined {
  const { id, status, detail } = frame;
  const code = readKey(WS_ERROR_CODES, frame.code, UNKNOWN_ERROR_CODE);
  return (id === undefined || isText(id)) &&
    code !== undefined &&
    isCount(status) &&
    isText(detail)
    ? {
        type: "error",
        ...(id === undefined ? {} : { id }),
        code,
        status,
        detail,
      }
    : undefined;
}
