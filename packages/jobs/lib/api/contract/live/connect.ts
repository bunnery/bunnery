import type { EventName } from "../constants";
import type { EventWire, JobsApiAckRejection, JobsApiGapMessage } from "../ws";
import type {
  JobsLivePosition,
  JobsLiveSnapshot,
  JobsLiveSocketFactory,
  LiveClientOptions,
  LiveHold,
  LiveHolderSpec,
  LiveTimers,
} from "./client";
import type { JobsLiveEncryptor } from "./encrypted";
import type { JobsLiveEventsOptions, JobsLiveItem } from "./events";
import { LiveClient, socketUrl } from "./client";
import { liveEvents } from "./events";

/** What one subscription is told: each callback is optional. */
export interface JobsLiveHandlers<E extends EventName = EventName> {
  /** Only these event types. Default: every type on the channels. */
  readonly events?: readonly E[];
  /**
   * Called for each event on the channels, once per event even when several
   * of them carry it. It runs on the client's path: queue slow work rather
   * than doing it here.
   */
  readonly onEvent?: (event: Extract<EventWire, { type: E }>) => void;
  /**
   * Called when events on the channels may have been missed (the server
   * could not replay them, it restarted, or the client fell behind): read
   * the state again over HTTP.
   */
  readonly onGap?: (gap: JobsApiGapMessage) => void;
  /** Called with the channels the server refused, each with why, whenever they change. */
  readonly onRejected?: (rejected: readonly JobsApiAckRejection[]) => void;
}

/** A hold on some channels, until `unsubscribe()`. */
export interface JobsLiveSubscription<E extends EventName = EventName> {
  /** Replaces the channels and the handlers. */
  readonly update: (
    channels: readonly string[],
    handlers?: JobsLiveHandlers<E>,
  ) => void;
  /** Ends the hold; the last holder of a channel unsubscribes it on the server. */
  readonly unsubscribe: () => void;
  /** The channels the server refused for this hold, each with why. */
  readonly rejected: () => readonly JobsApiAckRejection[];
  /**
   * Settles once the server answered this hold: resolves when it holds every
   * channel (with a filter covering `events`), so an event published from
   * then on reaches the handlers; rejects with an `Error` when it refused
   * one, whose `cause` is the refusals (`rejected()`), or when the client
   * closed or was refused first, whose `cause` is the snapshot's `reason`.
   * Before the first connection, and while reconnecting, it waits. After
   * `update()` with other channels or events it is a new promise, for them.
   * A rejection nobody reads is not reported as unhandled.
   */
  readonly ready: Promise<void>;
}

/** Options of {@link connectJobsLive}. */
export interface JobsLiveOptions {
  /**
   * The socket's address: `ws(s)://host/<basePath><websocket.path>`, or
   * `http(s)://`, which is turned into `ws(s)://`; or a function that gives
   * it at each connection attempt. `jobsLiveUrl()` builds it from `/meta`.
   */
  readonly url: string | (() => string);
  /**
   * A position an earlier client's `position()` gave, saved by the app (in
   * a file, a database): the first connection resumes after it, so a
   * restarted process gets the events it missed while it was down. The
   * server replays what it still holds (its `websocket.replay` buffer:
   * 1,000 events or 5 minutes by default); past that the subscriptions are
   * told of a `resume-expired` gap, and after a server restart or on
   * another replica of an `epoch-changed` gap: read the state again over
   * HTTP then. Events handed out after the position was saved arrive again,
   * so handle them idempotently. It covers the subscriptions made before
   * the first connection is live, that is in the same tick as
   * `connectJobsLive()`. The client never writes the position anywhere
   * itself. Default: none, start from now.
   */
  readonly resumeFrom?: JobsLivePosition;
  /**
   * Encrypts every message, both ways: what `createEncryptor()` of
   * `@bunnery/encryption` returns. The client then offers only the
   * `bun-jobs.v1.encrypted` subprotocol and never connects in plain text.
   * Default: none, a plain connection offering `bun-jobs.v1`.
   */
  readonly encryptor?: JobsLiveEncryptor;
  /**
   * The path, and after a `?` the query, this client seals into its first
   * message in place of the URL's own. Set it to the server's
   * `websocket.encryption.path` when this client reaches the API by another
   * route than the one the server was told, such as straight to an internal
   * address. Not needed behind a proxy that rewrites the path. Needs an
   * `encryptor`. Default: the URL's path and query.
   */
  readonly sealedPath?: string;
  /**
   * Makes the `WebSocket` underneath, given the URL and the subprotocols to
   * offer: for headers the server's `authorize` reads, or a test's fake. Pass
   * `protocols` on unchanged; an encrypted client seals them. Default:
   * `new WebSocket(url, protocols)`.
   */
  readonly createSocket?: JobsLiveSocketFactory;
  /**
   * `false` ends the client at the first close (state `"closed"`, with the
   * close's `reason`). Otherwise how it reconnects: the first delay before
   * jitter, the longest, and how long a connection must stay up before its
   * counts of policy closes reset. Default:
   * `{ initialMs: 500, maxMs: 30000, stableAfterMs: 60000 }`.
   */
  readonly reconnect?:
    | false
    | {
        /** The first delay, in ms, before half of it is jittered. Default: `500`. */
        readonly initialMs?: number;
        /** The longest delay, in ms. Default: `30000`. */
        readonly maxMs?: number;
        /** How long, in ms, a connection must stay up before the policy-close count resets. Default: `60000`. */
        readonly stableAfterMs?: number;
      };
  /**
   * Attempts after a connection that never opened, before the first one ever
   * did, before it gives up as `"refused"`: a browser cannot see why an
   * upgrade was refused. Default: `2`.
   */
  readonly maxRefusedRetries?: number;
  /** Reconnects after a `1003`, `1008` or `1009` close before it gives up as `"refused"` with reason `"policy"`. Default: `3`. */
  readonly maxPolicyRetries?: number;
  /** The heartbeat interval, in ms, expected until the server's `hello` says its own. Default: `25000`. */
  readonly heartbeatMs?: number;
  /** The slack, in ms, on top of two heartbeats before the connection counts as lost. Default: `5000`. */
  readonly heartbeatSlackMs?: number;
  /** With the server's heartbeats off, how long, in ms, the connection may be idle before a `ping`. Default: `25000`. */
  readonly pingIntervalMs?: number;
  /**
   * The client's own send budget, frames a second, under the server's
   * `websocket.messagesPerSecond` (`20` by default): lower it with the
   * server's. Default: `10`.
   */
  readonly messagesPerSecond?: number;
  /**
   * Told of every authorization failure: `401` for a `4401` close, and the
   * status of each `401` or `403` refusal of a channel or `error` frame. The
   * client handles the failure either way. Default: nothing.
   */
  readonly onAuthFailure?: (status: 401 | 403) => void;
  /** For tests of this package and its UI, not for apps: timers, randomness and internal limits. */
  readonly "~internals"?: {
    /** Timers and clock. */
    readonly timers?: LiveTimers;
    /** A number in `[0, 1)`, for backoff jitter. */
    readonly random?: () => number;
    /** Most seen `seq`s remembered for de-duplication. */
    readonly seenLimit?: number;
    /** Largest subscribe frame, in characters. */
    readonly maxFrameChars?: number;
    /** How long to hold frames back after a `RATE_LIMITED` error, in ms. */
    readonly rateLimitPauseMs?: number;
    /**
     * Don't connect until `open()`: for a framework module that connects at
     * its application's start, after its handlers have subscribed.
     */
    readonly deferStart?: boolean;
  };
}

/** A live connection: what {@link connectJobsLive} returns. */
export interface JobsLive {
  /**
   * Holds channels until `unsubscribe()`. Two holds on one channel share one
   * server subscription, with their event filters merged; each still gets
   * only the events it asked for, once each.
   *
   * @param channels Channel names, from `jobsLiveChannels`.
   * @throws a `TypeError` for a `channels` that is not an array of strings.
   */
  readonly subscribe: <const E extends EventName = EventName>(
    channels: readonly string[],
    handlers?: JobsLiveHandlers<E>,
  ) => JobsLiveSubscription<E>;
  /**
   * The events on `channels` as an async iterator, for `for await`: each
   * event once, and inline, each gap where events may be missing. Leaving
   * the loop (`break`, `return`, a throw) or the `signal` aborting
   * unsubscribes. `close()`, a refused connection, or every channel
   * refused ends it once the items already waiting are read; one made
   * after `close()` or a refusal ends at once. Events wait in a bounded buffer
   * (`maxBuffered`), so a slow loop never slows the socket.
   *
   * @param channels Channel names, from `jobsLiveChannels`.
   * @throws a `TypeError` for a `channels` that is not an array of strings,
   *   a `signal` that is not an `AbortSignal`, or a `maxBuffered` that is
   *   not a positive integer.
   */
  readonly events: <const E extends EventName = EventName>(
    channels: readonly string[],
    options?: JobsLiveEventsOptions<E>,
  ) => AsyncIterableIterator<JobsLiveItem<E>>;
  /** Where the connection stands: the same object until something changes. */
  readonly snapshot: () => JobsLiveSnapshot;
  /** Calls `listener` after each change of the snapshot; returns what stops it. */
  readonly onChange: (
    listener: (snapshot: JobsLiveSnapshot) => void,
  ) => () => void;
  /**
   * Where the connection stands, to save and pass as `resumeFrom` after a
   * restart: the epoch and the highest `seq` every handler and loop has
   * been handed (an `events()` loop's waiting events hold it back, so a
   * position saved after handling an item never passes one not yet read).
   * `undefined` until the server's first `hello`, unless `resumeFrom` was
   * given.
   */
  readonly position: () => JobsLivePosition | undefined;
  /** The server's id for the current connection, from its `hello`; `undefined` while not live. */
  readonly sessionId: string | undefined;
  /** Closes the socket and stops reconnecting. The subscriptions stay registered. */
  readonly close: () => void;
  /** Connects again after `close()` or a refusal, with the subscriptions it holds. */
  readonly open: () => void;
}

/** Throws the `TypeError` for an option. */
function refuse(message: string): never {
  throw new TypeError(`connectJobsLive: ${message}`);
}

/** Checks an optional count of ms or retries. */
function checkCount(
  value: number | undefined,
  name: string,
  { integer = false, positive = false } = {},
): void {
  if (value === undefined) return;
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    (positive && value === 0) ||
    (integer && !Number.isInteger(value))
  )
    refuse(
      `${name} must be a ${positive ? "positive" : "non-negative"} ${integer ? "integer" : "number"}`,
    );
}

/** Checks a list of channel names. */
function checkChannels(
  channels: readonly string[],
  method: "subscribe" | "events" = "subscribe",
): void {
  if (
    !Array.isArray(channels) ||
    !channels.every((channel) => typeof channel === "string")
  )
    throw new TypeError(
      `JobsLive.${method}: channels must be an array of channel names`,
    );
}

/** Checks the options of `JobsLive.events()`. */
function checkEventsOptions(options: JobsLiveEventsOptions<EventName>): void {
  const fail = (message: string): never => {
    throw new TypeError(`JobsLive.events: ${message}`);
  };
  if (typeof options !== "object" || options === null)
    fail("options must be an object");
  const { signal, maxBuffered } = options;
  if (
    signal !== undefined &&
    (typeof signal !== "object" ||
      signal === null ||
      typeof signal.addEventListener !== "function" ||
      typeof signal.aborted !== "boolean")
  )
    fail("signal must be an AbortSignal");
  if (
    maxBuffered !== undefined &&
    (typeof maxBuffered !== "number" ||
      !Number.isInteger(maxBuffered) ||
      maxBuffered < 1)
  )
    fail("maxBuffered must be a positive integer");
}

/** The hold spec for a subscription's channels and handlers. */
function holderSpec(
  channels: readonly string[],
  handlers: JobsLiveHandlers<EventName>,
): LiveHolderSpec {
  return {
    channels,
    events: handlers.events,
    onEvent: handlers.onEvent && ((event) => handlers.onEvent?.(event)),
    onGap: handlers.onGap,
    onRejected: handlers.onRejected,
  };
}

/**
 * Connects to the live socket of `createJobsApi()` at once, and keeps
 * reconnecting until `close()`, resuming where it left off.
 *
 * @throws a `TypeError`, before connecting, for a `url` that is not `ws:`,
 *   `wss:`, `http:` or `https:`, an `encryptor` without its `"~channel"`
 *   member, a `sealedPath` that does not start with `/` or comes without an
 *   `encryptor`, a `createSocket` that is not a function, and a count that
 *   is not one.
 */
export function connectJobsLive(options: JobsLiveOptions): JobsLive {
  if (typeof options !== "object" || options === null)
    refuse("options must be an object");
  const { url, encryptor, sealedPath, createSocket, reconnect } = options;
  if (typeof url === "string") {
    try {
      socketUrl(url);
    } catch (error) {
      refuse(
        error instanceof TypeError && !error.message.startsWith("Invalid URL")
          ? error.message
          : `url must be an absolute ws:, wss:, http: or https: URL`,
      );
    }
  } else if (typeof url !== "function")
    refuse("url must be a string or a function");
  if (
    encryptor !== undefined &&
    (typeof encryptor !== "object" ||
      encryptor === null ||
      typeof encryptor["~channel"] !== "function")
  )
    refuse(
      "encryptor must be what createEncryptor() of @bunnery/encryption returns",
    );
  if (sealedPath !== undefined) {
    if (typeof sealedPath !== "string" || !sealedPath.startsWith("/"))
      refuse('sealedPath must be a path starting with "/"');
    if (encryptor === undefined)
      refuse("sealedPath needs an encryptor: a plain connection seals nothing");
  }
  const { resumeFrom } = options;
  if (
    resumeFrom !== undefined &&
    (typeof resumeFrom !== "object" ||
      resumeFrom === null ||
      typeof resumeFrom.epoch !== "string" ||
      resumeFrom.epoch === "" ||
      typeof resumeFrom.seq !== "number" ||
      !Number.isInteger(resumeFrom.seq) ||
      resumeFrom.seq < 0)
  )
    refuse(
      "resumeFrom must be what position() returned: { epoch, seq } with a non-empty epoch and a non-negative integer seq",
    );
  if (createSocket !== undefined && typeof createSocket !== "function")
    refuse("createSocket must be a function");
  if (
    reconnect !== undefined &&
    reconnect !== false &&
    (typeof reconnect !== "object" || reconnect === null)
  )
    refuse("reconnect must be false or an object");
  const backoff = reconnect === false ? undefined : reconnect;
  checkCount(backoff?.initialMs, "reconnect.initialMs", { positive: true });
  checkCount(backoff?.maxMs, "reconnect.maxMs", { positive: true });
  checkCount(backoff?.stableAfterMs, "reconnect.stableAfterMs");
  checkCount(options.maxRefusedRetries, "maxRefusedRetries", { integer: true });
  checkCount(options.maxPolicyRetries, "maxPolicyRetries", { integer: true });
  checkCount(options.heartbeatMs, "heartbeatMs");
  checkCount(options.heartbeatSlackMs, "heartbeatSlackMs");
  checkCount(options.pingIntervalMs, "pingIntervalMs", { positive: true });
  checkCount(options.messagesPerSecond, "messagesPerSecond", {
    positive: true,
  });
  if (
    options.onAuthFailure !== undefined &&
    typeof options.onAuthFailure !== "function"
  )
    refuse("onAuthFailure must be a function");

  const internals = options["~internals"] ?? {};
  const settings: LiveClientOptions = {
    url,
    createSocket,
    encryptor,
    sealedPath,
    reconnect: reconnect !== false,
    backoffInitialMs: backoff?.initialMs,
    backoffMaxMs: backoff?.maxMs,
    stableAfterMs: backoff?.stableAfterMs,
    maxRefusedRetries: options.maxRefusedRetries,
    maxPolicyRetries: options.maxPolicyRetries,
    heartbeatMs: options.heartbeatMs,
    heartbeatSlackMs: options.heartbeatSlackMs,
    pingIntervalMs: options.pingIntervalMs,
    messagesPerSecond: options.messagesPerSecond,
    onAuthFailure: options.onAuthFailure,
    timers: internals.timers,
    random: internals.random,
    seenLimit: internals.seenLimit,
    maxFrameChars: internals.maxFrameChars,
    rateLimitPauseMs: internals.rateLimitPauseMs,
    resumeFrom:
      resumeFrom === undefined
        ? undefined
        : { epoch: resumeFrom.epoch, seq: resumeFrom.seq },
  };
  const client = new LiveClient(settings);

  const live: JobsLive = {
    subscribe: <const E extends EventName = EventName>(
      channels: readonly string[],
      handlers: JobsLiveHandlers<E> = {},
    ): JobsLiveSubscription<E> => {
      checkChannels(channels);
      const hold: LiveHold = client.hold(
        holderSpec(
          channels,
          handlers as unknown as JobsLiveHandlers<EventName>,
        ),
      );
      return {
        update: (next, nextHandlers = {}) => {
          checkChannels(next);
          hold.update(
            holderSpec(
              next,
              nextHandlers as unknown as JobsLiveHandlers<EventName>,
            ),
          );
        },
        unsubscribe: hold.release,
        rejected: hold.rejected,
        get ready() {
          return hold.ready();
        },
      };
    },
    events: <const E extends EventName = EventName>(
      channels: readonly string[],
      options: JobsLiveEventsOptions<E> = {},
    ): AsyncIterableIterator<JobsLiveItem<E>> => {
      checkChannels(channels, "events");
      checkEventsOptions(options);
      return liveEvents(
        {
          hold: (spec) => client.hold(spec),
          snapshot: client.getSnapshot,
          onChange: client.subscribe,
          position: client.position,
        },
        [...channels],
        options,
      );
    },
    snapshot: client.getSnapshot,
    position: client.position,
    onChange: (listener) =>
      client.subscribe(() => listener(client.getSnapshot())),
    get sessionId() {
      return client.sessionId;
    },
    close: () => client.stop(),
    open: () => client.start(),
  };
  if (internals.deferStart !== true) client.start();
  return live;
}
