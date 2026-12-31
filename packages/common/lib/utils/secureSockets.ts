/**
 * The server's side of encrypted WebSocket connections: what each socket is
 * at, from the client's first message (its hello) to the close. A channel
 * (`../channel.ts`) and the gateways of `@bunnery/nest` both run on it, so
 * there is one handshake, one numbering and one set of close codes. The
 * cryptography is in `@bunnery/encryption`, known here by its shape alone.
 *
 * Internal: not exported from the package's entries.
 */
import { readError } from "@bunnery/contract/lib/readError";
import type { Server, ServerWebSocket } from "bun";
import type { WebSocketClientData } from "../BunWebSocket";
import type { LoggerLike } from "../logging";

/** What an encrypted connection is for, to compare with what the client's hello says. */
export interface ChannelAddress {
  /** The path the client connected to. */
  readonly path: string;
  /** The query, without the `?`; empty for none. */
  readonly query: string;
  /** The channel's subprotocol, when it has one. */
  readonly subprotocol?: string;
}

/** One encrypted connection's keys at work; each call is for the next message of its direction. */
export interface ChannelSession {
  /** What the client is sent before anything else. */
  readonly answer: Uint8Array;
  /** Seals the next message to the client; throws when the keys have done their share. */
  readonly seal: (message: string | Uint8Array) => Uint8Array;
  /** Opens the client's next message; throws for any other frame, or a changed one. */
  readonly open: (frame: Uint8Array) => string | Uint8Array;
}

/** The server's half of an encrypted channel: what `createDecryptor()` of `@bunnery/encryption/server` returns. */
export interface ChannelDecryptor {
  /**
   * Opens a client's hello: to the connection's keys, or to the code it is
   * refused with. Rejects when the server itself failed, to load its keys for
   * example. Called by the channel, never by an app.
   */
  readonly "~channel": (
    hello: Uint8Array,
    address: ChannelAddress,
  ) => Promise<ChannelSession | string>;
}

/**
 * The options of a channel's `handler()`: the decryptor of an encrypted
 * channel, and where the channel's records go. A plain channel takes only
 * `logger`.
 */
export interface ChannelHandlerOptions {
  /** What opens the clients' messages: `createDecryptor({ keys })`, from `@bunnery/encryption/server`. */
  readonly decryptor: ChannelDecryptor;
  /**
   * The path the client connected to, when a proxy changes it on the way. It
   * is compared with the one the client sealed. With a `?` in it, what follows
   * is the client's query; without one, the query that arrived is compared.
   * Default: the path that arrived, `data.path`.
   */
  readonly path?: (data: WebSocketClientData) => string;
  /**
   * Where the channel's records go: a message its contract refused under
   * `messageValidation: "warn"`, a handler that threw, a hello that could
   * not be opened. Any logger `resolveLogger` takes (pino, winston, a Nest
   * logger, a `LogSink`, …). Default: the logger of the router whose `ws()`
   * registers the handler, read when a record is written, so a later
   * `setLogger()` is followed; and the console logger before that.
   */
  readonly logger?: LoggerLike;
}

/** How long a client of an encrypted connection has for its hello, in ms. */
const HELLO_MS = 10_000;
/** A socket's close code when its hello is refused: the client's fault, and not worth another try. */
const REFUSED = 1008;
/** A socket's close code when its encryption broke off: the client may connect again, for new keys. */
const BROKEN = 4700;
/** A socket's close code when the server cannot encrypt. */
const UNAVAILABLE = 1011;

/** The least time between two reports of a failure that anyone can cause again and again, in ms. */
const REPORT_MS = 10_000;

/** Whether to report now: `true` at most once in {@link REPORT_MS}. One for each kind of report. */
export function seldom(): () => boolean {
  let next = -Infinity;
  return () => {
    const now = performance.now();
    if (now < next) return false;
    next = now + REPORT_MS;
    return true;
  };
}

/**
 * Whether `failure` is the one reported last: the same `Error`, or the same
 * thrown value that {@link readError} wrapped.
 */
function sameFailure(failure: Error, reported: Error | undefined): boolean {
  return (
    reported !== undefined &&
    (failure === reported ||
      (failure.cause !== undefined && failure.cause === reported.cause))
  );
}

/**
 * The port a socket's data says it arrived on, if it says one. A channel
 * publishes through any socket, whose data this package may not have made.
 */
function readPort(data: unknown): number | undefined {
  if (typeof data !== "object" || data === null || !("port" in data)) {
    return undefined;
  }
  return typeof data.port === "number" ? data.port : undefined;
}

/** One socket's encryption. */
interface SecureState {
  /** The connection's keys, once its hello is accepted. */
  session?: ChannelSession;
  /** Whether the hello is being opened, or has been. */
  started: boolean;
  /** Whether the socket is closed, or being closed: nothing more is read or written. */
  closed: boolean;
  /** Resolves once messages can be sent (`true`), or never will be (`false`). */
  readonly ready: Promise<boolean>;
  /** Settles {@link ready}. */
  readonly settle: (ready: boolean) => void;
  /** Closes a socket whose hello does not come. */
  readonly timer: ReturnType<typeof setTimeout>;
}

/** A socket, whatever its data is declared as. */
type Socket = ServerWebSocket<WebSocketClientData>;

/** What {@link secureSockets} needs of who serves the connections. */
export interface SecureSocketsOptions {
  /** The server's half for `ws`, asked when its hello arrives. What it throws closes the socket, as a key that cannot be loaded does. */
  readonly encryption: (ws: Socket) => ChannelHandlerOptions;
  /** The subprotocol `ws` is expected to have sealed; `undefined` for none. */
  readonly subprotocol: (data: WebSocketClientData) => string | undefined;
  /** Told of the server's own failure to open a hello: once for each failure, and not more often than {@link seldom} says. */
  readonly failed: (error: Error) => void;
  /** Told that `ws` has its keys, before any message of it is read. Default: nothing. */
  readonly accepted?: (ws: Socket) => void;
  /** How bytes and a close are written. Default: the socket's own `send` and `close`. */
  readonly raw?: {
    /** Sends `frame` uncompressed, and answers Bun's status. */
    readonly send: (ws: Socket, frame: Uint8Array) => number;
    /** Closes `ws`. */
    readonly close: (ws: Socket, code?: number, reason?: string) => void;
  };
}

/** The encrypted connections of one channel, or of one adapter. */
export interface SecureSockets {
  /** Starts the time `ws` has for its hello. Safe to call twice. */
  begin: (ws: Socket) => void;
  /** Forgets `ws`, which is closed. */
  end: (ws: Socket) => void;
  /** Closes `ws`; the frames still on their way to it are lost. The reason can be read on the way. */
  close: (ws: Socket, code?: number, reason?: string) => void;
  /** Closes `ws` as one the server cannot encrypt for. */
  unavailable: (ws: Socket) => void;
  /**
   * What `frame` of `ws` says, or `undefined` for a hello and for a frame that
   * closed the socket. The frame is what Bun hands over, whatever the socket's
   * `binaryType`.
   */
  open: (
    ws: Socket,
    frame: string | Uint8Array | ArrayBuffer,
  ) => string | Uint8Array | undefined;
  /** Whether messages can be sent to `ws`, once that is known; `undefined` for a socket that was not begun. */
  ready: (ws: Socket) => Promise<boolean> | undefined;
  /**
   * Encrypts and sends one message to `ws`, and answers Bun's status: `0` for
   * a socket without keys, which is sent nothing. Sealing and sending are one
   * step, so a frame's number is its place on the wire.
   */
  transmit: (ws: Socket, message: string | Uint8Array) => number;
  /**
   * Encrypts and sends `message` to each of these sockets that is subscribed
   * to `topic`: those on the same server as `target`, a socket (itself left
   * out) or a server. Answers `-1` when any is under backpressure, `0` when
   * none was sent to, else the bytes sent to all of them.
   */
  publish: <T>(
    target: ServerWebSocket<T> | Server<T>,
    topic: string,
    message: string | Uint8Array,
  ) => number;
  /** How many of these sockets {@link publish} would send to. */
  subscribers: <T>(
    target: ServerWebSocket<T> | Server<T>,
    topic: string,
  ) => number;
}

/** Serves encrypted connections: see {@link SecureSockets}. */
export function secureSockets({
  encryption,
  subprotocol,
  failed,
  accepted,
  raw = {
    // Uncompressed: what is encrypted does not get smaller.
    send: (ws, frame) => ws.send(frame, false),
    close: (ws, code, reason) => ws.close(code, reason),
  },
}: SecureSocketsOptions): SecureSockets {
  /** Each socket's state. */
  const states = new WeakMap<object, SecureState>();
  /** The sockets whose hello is accepted: those that are published to. */
  const members = new Set<Socket>();
  /** The server's failure that was reported last. */
  let reported: Error | undefined;
  /** Whether another may be. */
  const mayReport = seldom();

  /** Marks `ws` as closed. */
  const forget = (ws: Socket, state: SecureState): void => {
    state.closed = true;
    clearTimeout(state.timer);
    members.delete(ws);
    state.settle(false);
  };

  /** Closes `ws`; the frames still on their way to it are lost. */
  const shut = (
    ws: Socket,
    state: SecureState,
    code?: number,
    reason?: string,
  ): void => {
    forget(ws, state);
    raw.close(ws, code, reason);
  };

  /** The state of `ws`, which starts its time for the hello. */
  const stateOf = (ws: Socket): SecureState => {
    const known = states.get(ws);
    if (known !== undefined) return known;
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const state: SecureState = {
      started: false,
      closed: false,
      ready: promise,
      settle: resolve,
      timer: setTimeout(
        () => shut(ws, state, REFUSED, "HELLO_TIMEOUT"),
        HELLO_MS,
      ),
    };
    states.set(ws, state);
    return state;
  };

  /** Opens the hello `frame` of `ws`, and answers it. */
  const acceptHello = async (
    ws: Socket,
    state: SecureState,
    frame: Uint8Array,
  ): Promise<void> => {
    let result: ChannelSession | string;
    try {
      const { decryptor, path } = encryption(ws);
      const data = ws.data;
      const called = path?.(data) ?? data.path;
      const queryAt = called.indexOf("?");
      result = await decryptor["~channel"](frame, {
        path: queryAt === -1 ? called : called.slice(0, queryAt),
        query:
          queryAt === -1 ? data.search.slice(1) : called.slice(queryAt + 1),
        subprotocol: subprotocol(data),
      });
    } catch (error) {
      // The server's own failure, such as a key service that is down, or a
      // `path` that throws. Nothing a client sealed is in it. Every hello until
      // the next load fails with the same error, and a `path` may make a new one
      // each time. Anyone may send a hello, so neither may fill the log.
      const failure = readError(error);
      if (!sameFailure(failure, reported) && mayReport()) {
        reported = failure;
        failed(failure);
      }
      if (!state.closed) shut(ws, state, UNAVAILABLE, "ENCRYPTION_UNAVAILABLE");
      return;
    }
    if (state.closed) return;
    if (typeof result === "string") {
      shut(ws, state, REFUSED, result);
      return;
    }
    if (raw.send(ws, result.answer) === 0) {
      shut(ws, state, BROKEN, "FRAME_DROPPED");
      return;
    }
    clearTimeout(state.timer);
    state.session = result;
    members.add(ws);
    state.settle(true);
    accepted?.(ws);
  };

  const transmit: SecureSockets["transmit"] = (ws, message) => {
    const state = states.get(ws);
    if (state?.session === undefined || state.closed) return 0;
    let frame: Uint8Array;
    try {
      frame = state.session.seal(message);
    } catch {
      shut(ws, state, BROKEN, "KEY_LIMIT");
      return 0;
    }
    const status = raw.send(ws, frame);
    // Bun dropped it, and the client would refuse every later one.
    if (status === 0) shut(ws, state, BROKEN, "FRAME_DROPPED");
    return status;
  };

  /** The sockets on `target`'s server that are subscribed to `topic`, but for `target` itself. */
  const subscribed = <T>(
    target: ServerWebSocket<T> | Server<T>,
    topic: string,
  ): Socket[] => {
    // Topics are a server's own, and the sockets may be on several.
    const port = "upgrade" in target ? target.port : readPort(target.data);
    return [...members].filter((ws) => {
      if (Object.is(ws, target) || !ws.isSubscribed(topic)) return false;
      const arrived = ws.data.port;
      return port === undefined || arrived === undefined || arrived === port;
    });
  };

  return {
    begin: (ws) => void stateOf(ws),
    end(ws) {
      const state = states.get(ws);
      if (state !== undefined) forget(ws, state);
    },
    close: (ws, code, reason) => shut(ws, stateOf(ws), code, reason),
    unavailable: (ws) =>
      shut(ws, stateOf(ws), UNAVAILABLE, "ENCRYPTION_UNAVAILABLE"),
    open(ws, received) {
      const frame =
        received instanceof ArrayBuffer ? new Uint8Array(received) : received;
      const state = stateOf(ws);
      if (state.closed) return undefined;
      if (state.session !== undefined) {
        try {
          if (typeof frame !== "string") return state.session.open(frame);
        } catch {
          // Closed below. Why it did not open is nobody's to know.
        }
        shut(ws, state, BROKEN, "ENCRYPTION_FAILED");
      } else if (typeof frame === "string") {
        shut(ws, state, REFUSED, "ENCRYPTION_REQUIRED");
      } else if (state.started) {
        // Nothing is sent before the answer.
        shut(ws, state, REFUSED, "MALFORMED");
      } else {
        state.started = true;
        void acceptHello(ws, state, frame);
      }
      return undefined;
    },
    ready: (ws) => states.get(ws)?.ready,
    transmit,
    publish(target, topic, message) {
      let bytes = 0;
      let waits = false;
      for (const ws of subscribed(target, topic)) {
        const status = transmit(ws, message);
        if (status === -1) waits = true;
        else bytes += status;
      }
      return waits ? -1 : bytes;
    },
    subscribers: (target, topic) => subscribed(target, topic).length,
  };
}
