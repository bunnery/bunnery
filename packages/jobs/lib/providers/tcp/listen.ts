import type {
  DuplexSession,
  ExecuteFacet,
  ExecuteOpenContext,
  TransportCapabilities,
  TransportClose,
} from "../../provider/index";
import type { FramingSocket, TcpEndpoint } from "./socket";
import { ProviderError } from "../../provider/index";
import { TCP_MAX_DURATION_MS } from "./facet";
import {
  FrameInbox,
  FrameReader,
  FrameWriter,
  parseTcpUrl,
  TCP_ALPN,
  TCP_MAX_BUFFERED_BYTES,
  TCP_MAX_FRAME_BYTES,
} from "./socket";

/**
 * The `tcp-reverse` execute facet: the worker listens on TCP, TLS or a Unix
 * socket, and each executor that dials in is one session, binary frames
 * behind a 4-byte length exactly as on `tcp`. What `tcpListen` configures.
 */

/** How long a connection has to finish its TLS handshake before it is cut. */
const HANDSHAKE_TIMEOUT_MS = 10_000;

/** How long a closing connection waits for its queue to empty and the peer's FIN before it is cut. */
const CLOSE_GRACE_MS = 2_000;

/** The TCP keep-alive delay: a backstop under the application's heartbeat. */
const KEEPALIVE_MS = 10_000;

/** The certificate a listener serves, and the client certificates it asks for. */
export interface TcpListenTlsOptions {
  /** PEM certificate chain the executors verify. */
  readonly cert: string;
  /** PEM private key for `cert`. */
  readonly key: string;
  /** PEM certificate(s) the executors' client certificates are checked against, for mutual TLS. */
  readonly ca?: string | readonly string[];
  /** Ask each executor for a client certificate, checked against `ca`, and refuse one without. Default `false`. */
  readonly requestCert?: boolean;
}

/**
 * A plain target's `listen.tls`, as the listen context carries it: the
 * certificate and key it serves, with `ca` and `requestCert` when given.
 * `undefined` without both a certificate and a key.
 */
function listenTlsOf(
  given: ExecuteOpenContext["tls"],
): TcpListenTlsOptions | undefined {
  if (given?.cert === undefined || given.key === undefined) return undefined;
  return {
    cert: given.cert,
    key: given.key,
    ...(given.ca === undefined ? {} : { ca: given.ca }),
    ...("requestCert" in given && typeof given.requestCert === "boolean"
      ? { requestCert: given.requestCert }
      : {}),
  };
}

/** The listening facet's settings. */
export interface TcpListenFacetOptions {
  /** Where to listen. Its scheme and host decide `confidential`, which the capabilities state. */
  readonly endpoint: TcpEndpoint;
  /**
   * The address as given, when the provider names its own (`tcpListen`):
   * the facet then locates itself, and the target names no `listen`. Unset
   * for a target's own `listen`.
   */
  readonly url?: string;
  /** The certificate, for `tcp+tls:`; the target's `listen.tls` is used when unset. */
  readonly tls?: TcpListenTlsOptions;
  /** The most bytes queued for the network on one connection before its session ends. Default 4 MiB. */
  readonly maxBufferedBytes?: number;
  /** The largest frame accepted from an executor. Default 16 MiB. */
  readonly maxFrameBytes?: number;
}

/**
 * The reason an address is not one a TCP listener takes, or `undefined`
 * when it is: `tcp+tls:` with a certificate, `tcp:` (sealed beyond a
 * loopback address) or `unix:` with none.
 */
export function tcpListenUrlProblem(
  url: string | URL,
  tls: TcpListenTlsOptions | undefined,
): string | undefined {
  const parsed = parseTcpUrl(url);
  if (!parsed.ok) {
    return `listen: ${parsed.reason}`;
  }
  const scheme = parsed.endpoint.scheme;
  if (scheme === "tcp+tls" && tls === undefined) {
    return "listen on tcp+tls: needs tls { cert, key }, the certificate the executors verify";
  }
  if (scheme !== "tcp+tls" && tls !== undefined) {
    return `listen takes tls only on tcp+tls:, not ${scheme}:`;
  }
  return undefined;
}

/** The socket Bun hands the listener's handlers, as this facet uses it. */
interface ListenedSocket extends FramingSocket {
  /** What the connection keeps. */
  data: Connection;
  /** The peer's address; unset on a Unix socket. */
  readonly remoteAddress: string | undefined;
  /** The peer's port. */
  readonly remotePort: number | undefined;
  /** Turns Nagle's algorithm off. */
  setNoDelay: (noDelay?: boolean) => boolean;
  /** Turns TCP keep-alive on. */
  setKeepAlive: (enable?: boolean, initialDelay?: number) => boolean;
}

/** What each accepted connection keeps. */
interface Connection {
  /** Rebuilds frames from the stream. */
  readonly reader: FrameReader;
  /** The outbound queue, once the connection can carry frames. */
  writer?: FrameWriter;
  /** The executor's frames, once the connection can carry frames. */
  inbox?: FrameInbox;
  /** Settles once, when the socket has closed. */
  readonly closed: PromiseWithResolvers<TransportClose>;
  /** Why the stream was refused, when it was. */
  failure?: string;
  /** Set once the session closes it on purpose. */
  closing: boolean;
  /** Set once the socket has closed. */
  ended: boolean;
  /** Set once the session is handed to the worker. */
  handed: boolean;
  /** Cuts a TLS connection that never finishes its handshake. */
  timer?: ReturnType<typeof setTimeout>;
}

/** One accepted connection as a session channel. */
function sessionOf(socket: ListenedSocket, label: string): DuplexSession {
  const connection = socket.data;
  const writer = connection.writer!;
  return {
    label,
    send: async (frame) => {
      if (connection.ended) {
        throw new Error(`the connection from ${label} is closed`);
      }
      writer.send(frame);
    },
    frames: connection.inbox!,
    closed: connection.closed.promise,
    // TCP has no close code: a refusal travels as a frame first.
    close: async () => {
      if (connection.ended || connection.closing) {
        await connection.closed.promise;
        return;
      }
      connection.closing = true;
      // What was sent goes out first; then the write side closes (FIN).
      // Cut after the grace either way.
      const grace = setTimeout(() => socket.terminate(), CLOSE_GRACE_MS);
      await Promise.race([writer.flushed(), Bun.sleep(CLOSE_GRACE_MS)]);
      try {
        socket.shutdown();
      } catch {
        socket.terminate();
      }
      await connection.closed.promise;
      clearTimeout(grace);
    },
    bufferedBytes: () => writer.buffered,
  };
}

/**
 * Listens until `signal` aborts, yielding one session per executor
 * connection once it can carry frames: accepted, the TLS handshake done,
 * the preface written. Stopping ends the listener; sessions already
 * yielded carry on, since the worker owns them.
 */
async function* accept(
  endpoint: TcpEndpoint,
  tls: TcpListenTlsOptions | undefined,
  signal: AbortSignal,
  maxBufferedBytes: number,
  maxFrameBytes: number,
): AsyncGenerator<DuplexSession> {
  const secure = endpoint.scheme === "tcp+tls";
  if (secure && tls === undefined) {
    throw new ProviderError(
      `a tcp+tls: listener needs a certificate: give tls { cert, key }, to tcpListen or as the target's listen.tls`,
      "misconfigured",
    );
  }
  const ready: DuplexSession[] = [];
  const waiting = new Set<ListenedSocket>();
  let wake: (() => void) | undefined;
  const begin = (socket: ListenedSocket): void => {
    const connection = socket.data;
    clearTimeout(connection.timer);
    if (endpoint.scheme !== "unix") {
      socket.setNoDelay(true);
      socket.setKeepAlive(true, KEEPALIVE_MS);
    }
    connection.writer = new FrameWriter(socket, maxBufferedBytes);
    connection.inbox = new FrameInbox(socket, maxBufferedBytes);
    connection.writer.preface();
    const label =
      endpoint.scheme === "unix"
        ? endpoint.label
        : `${endpoint.scheme}://${socket.remoteAddress}:${socket.remotePort}`;
    ready.push(sessionOf(socket, label));
    const woken = wake;
    wake = undefined;
    woken?.();
  };
  const handlers = {
    open(socket: ListenedSocket) {
      socket.data = {
        reader: new FrameReader(maxFrameBytes),
        closed: Promise.withResolvers<TransportClose>(),
        closing: false,
        ended: false,
        handed: false,
      };
      waiting.add(socket);
      if (secure) {
        socket.data.timer = setTimeout(
          () => socket.terminate(),
          HANDSHAKE_TIMEOUT_MS,
        );
      } else {
        begin(socket);
      }
    },
    handshake(socket: ListenedSocket, ok: boolean) {
      // A write before the handshake would be dropped, so the preface and
      // the session start here on TLS.
      if (!ok) {
        socket.data.failure = "its TLS handshake failed";
        socket.terminate();
        return;
      }
      begin(socket);
    },
    data(socket: ListenedSocket, chunk: Uint8Array) {
      const connection = socket.data;
      const frames = connection.reader.push(chunk);
      connection.inbox?.push(frames);
      if (connection.reader.failed !== undefined) {
        connection.failure =
          connection.reader.failed === "preface"
            ? "it did not start with the bun-jobs preface: it is not a bun-jobs executor"
            : `it sent a frame length the protocol refuses (${connection.reader.failed})`;
        socket.terminate();
      }
    },
    drain(socket: ListenedSocket) {
      socket.data.writer?.drain();
    },
    end(socket: ListenedSocket) {
      // The executor closed its side: nothing more will come.
      socket.data.inbox?.end();
      socket.end();
    },
    close(socket: ListenedSocket, error?: Error) {
      const connection = socket.data;
      clearTimeout(connection.timer);
      waiting.delete(socket);
      connection.ended = true;
      connection.writer?.close();
      connection.inbox?.end();
      const reason = connection.failure ?? error?.message;
      connection.closed.resolve({
        clean: reason === undefined,
        ...(reason === undefined ? {} : { reason }),
      });
    },
    error(socket: ListenedSocket, error: Error) {
      socket.data.failure ??= error.message;
    },
  };
  const tlsOptions: Bun.TLSOptions | undefined =
    secure && tls !== undefined
      ? {
          cert: tls.cert,
          key: tls.key,
          ...(tls.ca === undefined
            ? {}
            : { ca: typeof tls.ca === "string" ? tls.ca : [...tls.ca] }),
          // Wire format: a plain string is accepted and negotiates nothing.
          ALPNProtocols: TCP_ALPN,
          ...(tls.requestCert === true
            ? { requestCert: true, rejectUnauthorized: true }
            : {}),
        }
      : undefined;
  const withTls = tlsOptions === undefined ? {} : { tls: tlsOptions };
  let listener: { stop: (closeActiveConnections?: boolean) => void };
  try {
    listener =
      endpoint.scheme === "unix"
        ? Bun.listen<Connection>({
            unix: endpoint.path!,
            ...withTls,
            socket: handlers,
          })
        : Bun.listen<Connection>({
            hostname: endpoint.hostname!,
            port: endpoint.port!,
            ...withTls,
            socket: handlers,
          });
  } catch (error) {
    throw new ProviderError(
      `could not listen on ${endpoint.label}: ${error instanceof Error ? error.message : String(error)}`,
      "transient",
    );
  }
  const onAbort = (): void => {
    const woken = wake;
    wake = undefined;
    woken?.();
  };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    while (!signal.aborted) {
      const next = ready.shift();
      if (next === undefined) {
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        continue;
      }
      for (const socket of waiting) {
        if (socket.data.inbox === next.frames) {
          socket.data.handed = true;
          waiting.delete(socket);
          break;
        }
      }
      yield next;
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
    // Stops accepting; the sessions the worker holds carry on.
    listener.stop(false);
    for (const socket of waiting) {
      socket.terminate();
    }
    waiting.clear();
    ready.length = 0;
  }
}

/**
 * Builds the listening facet. `confidential` is the address's: TLS, a Unix
 * socket, or a loopback address. Listening on plain TCP anywhere else, the
 * sessions are sealed. An executor whose connection drops dials in again
 * and resumes its session.
 */
export function tcpListenFacet(options: TcpListenFacetOptions): ExecuteFacet {
  const maxBufferedBytes = options.maxBufferedBytes ?? TCP_MAX_BUFFERED_BYTES;
  const maxFrameBytes = options.maxFrameBytes ?? TCP_MAX_FRAME_BYTES;
  const capabilities: TransportCapabilities = Object.freeze({
    binding: "tcp-reverse",
    shape: "session",
    direction: "reverse",
    streaming: true,
    duplex: true,
    ordered: true,
    reliable: true,
    flowControl: true,
    maxFrameBytes,
    maxMessageBytes: maxFrameBytes,
    encoding: "binary",
    confidential: options.endpoint.confidential,
    resumable: true,
    maxDurationMs: TCP_MAX_DURATION_MS,
  } satisfies TransportCapabilities);
  const own = options.url;
  return Object.freeze({
    capabilities,
    ...(own === undefined
      ? {}
      : {
          // Its own address: a target with this provider names none.
          locate: async () => ({ url: own, label: options.endpoint.label }),
        }),
    listen: (context: ExecuteOpenContext): AsyncIterable<DuplexSession> => {
      return accept(
        options.endpoint,
        options.tls ?? listenTlsOf(context.tls),
        context.signal,
        maxBufferedBytes,
        maxFrameBytes,
      );
    },
  } satisfies ExecuteFacet);
}
