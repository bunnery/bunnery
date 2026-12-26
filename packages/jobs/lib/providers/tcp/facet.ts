import type {
  DuplexSession,
  ExecuteFacet,
  ExecuteOpenContext,
  TransportCapabilities,
  TransportClose,
} from "../../provider/index";
import type { FramingSocket, TcpEndpoint } from "./socket";
import { ProviderError } from "../../provider/index";
import {
  FrameInbox,
  FrameReader,
  FrameWriter,
  parseTcpUrl,
  TCP_ALPN,
  TCP_ALPN_NAME,
  TCP_MAX_BUFFERED_BYTES,
  TCP_MAX_FRAME_BYTES,
} from "./socket";

/**
 * The `tcp` execute facet: one session per connection, over TCP, TLS or a
 * Unix socket, carrying binary frames behind a 4-byte length. What
 * `tcpExecute` configures, and what a remote worker given a `tcp+tls:`,
 * `tcp:` or `unix:` URL uses.
 */

/** How long dialling (and TLS) may take before the attempt to open fails. */
const CONNECT_TIMEOUT_MS = 10_000;

/** How long a closing connection waits for its queue to empty and the peer's FIN before it is cut. */
const CLOSE_GRACE_MS = 2_000;

/** The TCP keep-alive delay: a backstop under the application's heartbeat. */
const KEEPALIVE_MS = 10_000;

/** No invocation limit of its own: the executor's `maxDurationMs` decides. Held at 24 h. */
export const TCP_MAX_DURATION_MS = 86_400_000;

/** The TLS settings a TCP facet dials with. */
export interface TcpTlsOptions {
  /** PEM certificate(s) to trust instead of the system's. */
  readonly ca?: string | readonly string[];
  /** The name to check the certificate against. Defaults to the URL's host. */
  readonly serverName?: string;
  /** A client certificate, PEM, for mutual TLS. Needs `key`. */
  readonly cert?: string;
  /** The client certificate's private key, PEM. */
  readonly key?: string;
}

/** The facet's own settings. */
export interface TcpFacetOptions {
  /** The executor's endpoint. Its scheme decides `confidential`, which the capabilities state. */
  readonly endpoint: TcpEndpoint;
  /** The executor's URL, when the facet should locate it (`tcpExecute`); unset, the target's `url` is used. */
  readonly url?: string;
  /** TLS settings of its own, for `tcp+tls:`; the target's `tls` is used when unset. */
  readonly tls?: TcpTlsOptions;
  /** The most bytes queued for the network before `send` rejects. Default 4 MiB. */
  readonly maxBufferedBytes?: number;
  /** The largest frame accepted from the executor. Default 16 MiB. */
  readonly maxFrameBytes?: number;
}

/** A transport error made to read as a sentence. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The socket Bun hands the handlers, as this facet uses it. */
interface BunTcpSocket extends FramingSocket {
  /** The negotiated ALPN protocol, or `false`. */
  readonly alpnProtocol: string | false | null;
  /** Turns Nagle's algorithm off. */
  setNoDelay: (noDelay?: boolean) => boolean;
  /** Turns TCP keep-alive on. */
  setKeepAlive: (enable?: boolean, initialDelay?: number) => boolean;
}

/**
 * Dials one connection and resolves once it can carry frames: connected,
 * the TLS handshake done (with `bun-jobs/1` negotiated, or no ALPN at all),
 * the preface written.
 */
export function dialTcpChannel(
  endpoint: TcpEndpoint,
  tls: TcpTlsOptions | undefined,
  context: Pick<ExecuteOpenContext, "signal">,
  maxBufferedBytes: number,
  maxFrameBytes: number,
): Promise<DuplexSession> {
  const secure = endpoint.scheme === "tcp+tls";
  const reader = new FrameReader(maxFrameBytes);
  const { promise: closed, resolve: settleClosed } =
    Promise.withResolvers<TransportClose>();
  const ready = Promise.withResolvers<DuplexSession>();
  let socket: BunTcpSocket | undefined;
  let writer: FrameWriter | undefined;
  let inbox: FrameInbox | undefined;
  let opened = false;
  let closing = false;
  let ended = false;
  let failure: string | undefined;
  /** How a failure to open reads: a certificate that does not verify is the configuration's, not the network's. */
  let failureKind: "transient" | "misconfigured" = "transient";

  const finish = (close: TransportClose): void => {
    if (ended) {
      return;
    }
    ended = true;
    writer?.close();
    inbox?.end();
    settleClosed(close);
    if (!opened) {
      ready.reject(
        new ProviderError(
          `could not open a session to ${endpoint.label}: ${close.reason ?? "the connection closed"}`,
          failureKind,
        ),
      );
    }
  };

  const session = (): DuplexSession => ({
    label: endpoint.label,
    send: async (frame) => {
      if (ended) {
        throw new Error(`the connection to ${endpoint.label} is closed`);
      }
      writer!.send(frame);
    },
    frames: inbox!,
    closed,
    // TCP has no close code: the session's own `close` message carries it.
    close: async () => {
      if (ended || closing) {
        await closed;
        return;
      }
      closing = true;
      // What was sent goes out first; then the write side closes (FIN) and
      // the executor ends the connection. Cut after the grace either way.
      const grace = setTimeout(() => socket?.terminate(), CLOSE_GRACE_MS);
      await Promise.race([writer!.flushed(), Bun.sleep(CLOSE_GRACE_MS)]);
      try {
        socket!.shutdown();
      } catch {
        socket?.terminate();
      }
      await closed;
      clearTimeout(grace);
    },
    bufferedBytes: () => writer?.buffered ?? 0,
  });

  const begin = (connected: BunTcpSocket): void => {
    if (
      secure &&
      connected.alpnProtocol &&
      connected.alpnProtocol !== TCP_ALPN_NAME
    ) {
      failure = `it negotiated ALPN ${JSON.stringify(connected.alpnProtocol)}, not ${TCP_ALPN_NAME}`;
      failureKind = "misconfigured";
      connected.terminate();
      return;
    }
    if (endpoint.scheme !== "unix") {
      connected.setNoDelay(true);
      connected.setKeepAlive(true, KEEPALIVE_MS);
    }
    writer = new FrameWriter(connected, maxBufferedBytes);
    inbox = new FrameInbox(connected, maxBufferedBytes);
    writer.preface();
    opened = true;
    ready.resolve(session());
  };

  const timer = setTimeout(() => {
    failure = `no connection within ${CONNECT_TIMEOUT_MS}ms`;
    socket?.terminate();
    finish({ clean: false, reason: failure });
  }, CONNECT_TIMEOUT_MS);
  const onAbort = (): void => {
    socket?.terminate();
    if (!opened) {
      ended = true;
      ready.reject(context.signal.reason);
    }
  };
  if (context.signal.aborted) {
    clearTimeout(timer);
    const reason: unknown = context.signal.reason;
    return Promise.reject(
      reason instanceof Error ? reason : new Error(String(reason)),
    );
  }
  context.signal.addEventListener("abort", onAbort, { once: true });
  void ready.promise
    .catch(() => {})
    .finally(() => {
      clearTimeout(timer);
      context.signal.removeEventListener("abort", onAbort);
    });

  const handlers = {
    open: (connected: BunTcpSocket) => {
      socket = connected;
      if (!secure) {
        begin(connected);
      }
    },
    handshake: (connected: BunTcpSocket, ok: boolean, error: Error | null) => {
      socket = connected;
      if (!ok) {
        failure = `its TLS certificate does not verify: ${error?.message ?? "refused"}`;
        failureKind = "misconfigured";
        connected.terminate();
        return;
      }
      begin(connected);
    },
    data: (connected: BunTcpSocket, chunk: Uint8Array) => {
      const frames = reader.push(chunk);
      inbox?.push(frames);
      if (reader.failed !== undefined) {
        failure =
          reader.failed === "preface"
            ? "it did not answer with the bun-jobs preface: it is not a bun-jobs executor"
            : `it sent a frame length the protocol refuses (${reader.failed})`;
        connected.terminate();
      }
    },
    drain: () => writer?.drain(),
    end: (connected: BunTcpSocket) => {
      // The executor closed its side: nothing more will come.
      connected.end();
    },
    close: (_connected: BunTcpSocket, error?: Error) => {
      finish({
        clean: failure === undefined && error === undefined,
        ...(failure !== undefined || error !== undefined
          ? { reason: failure ?? messageOf(error) }
          : {}),
      });
    },
    error: (_connected: BunTcpSocket, error: Error) => {
      failure ??= messageOf(error);
    },
    connectError: (_connected: BunTcpSocket, error: Error) => {
      failure ??= `could not connect: ${messageOf(error)}`;
      finish({ clean: false, reason: failure });
    },
  };

  const target =
    endpoint.scheme === "unix"
      ? { unix: endpoint.path! }
      : { hostname: endpoint.hostname!, port: endpoint.port! };
  const tlsOptions = secure
    ? {
        tls: {
          ...(tls?.ca === undefined
            ? {}
            : { ca: typeof tls.ca === "string" ? tls.ca : [...tls.ca] }),
          serverName: tls?.serverName ?? endpoint.hostname!,
          ...(tls?.cert === undefined ? {} : { cert: tls.cert }),
          ...(tls?.key === undefined ? {} : { key: tls.key }),
          // Wire format: a plain string is accepted and negotiates nothing.
          ALPNProtocols: TCP_ALPN,
        },
      }
    : {};
  const connect = Bun.connect as unknown as (
    options: object,
  ) => Promise<unknown>;
  connect({ ...target, ...tlsOptions, socket: handlers }).catch(
    (error: unknown) => {
      failure ??= `could not connect: ${messageOf(error)}`;
      finish({ clean: false, reason: failure });
    },
  );
  return ready.promise;
}

/**
 * Builds the facet for one endpoint. `confidential` is the endpoint's: TLS,
 * a Unix socket, or a loopback address. Over plain TCP to anything else the
 * session is sealed. A session whose connection drops is resumed on a new
 * connection to the same endpoint: the worker dials again, as `open` does.
 */
export function tcpFacet(options: TcpFacetOptions): ExecuteFacet {
  const maxBufferedBytes = options.maxBufferedBytes ?? TCP_MAX_BUFFERED_BYTES;
  const maxFrameBytes = options.maxFrameBytes ?? TCP_MAX_FRAME_BYTES;
  const capabilities: TransportCapabilities = Object.freeze({
    binding: "tcp",
    shape: "session",
    direction: "forward",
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
  return Object.freeze({
    capabilities,
    ...(options.url === undefined
      ? {}
      : {
          locate: async () => ({
            url: options.url!,
            label: options.endpoint.label,
          }),
        }),
    open: async (context: ExecuteOpenContext) => {
      const parsed = parseTcpUrl(context.endpoint.url);
      if (!parsed.ok) {
        throw new ProviderError(
          `the endpoint is not a tcp URL: ${parsed.reason}`,
          "misconfigured",
        );
      }
      return await dialTcpChannel(
        parsed.endpoint,
        options.tls ?? context.tls,
        context,
        maxBufferedBytes,
        maxFrameBytes,
      );
    },
  } satisfies ExecuteFacet);
}
