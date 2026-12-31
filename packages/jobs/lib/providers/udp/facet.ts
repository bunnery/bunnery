import type {
  DuplexSession,
  ExecuteFacet,
  ExecuteOpenContext,
  TransportCapabilities,
  TransportClose,
} from "../../provider/index";
import type {
  DatagramLink,
  DatagramTiming,
  WithDatagramLink,
} from "../../remote/protocol/datagram";
import type { UdpEndpoint } from "./socket";
import { ProviderError } from "../../provider/index";
import {
  DATAGRAM_LINK,
  newConnId,
  readResetDatagram,
  sameToken,
} from "../../remote/protocol/datagram";
import {
  DatagramInbox,
  parseUdpUrl,
  UDP_LIMITS,
  UDP_MAX_DURATION_MS,
} from "./socket";

/**
 * The experimental `udp` execute facet: one session per connection id, over
 * a connected UDP socket, one sealed binary frame per datagram. The session
 * makes it reliable (acknowledgements, retransmission, a window, fragments);
 * this carries datagrams and watches for a stateless reset. What
 * `udpExecute` configures, and what a remote worker given a `udp:` URL uses.
 */

/** What the facet takes. */
export interface UdpFacetOptions {
  /** Where the executor listens. */
  readonly endpoint: UdpEndpoint;
  /** The URL `locate()` reports, when the facet was configured with one. */
  readonly url?: string;
  /** The largest datagram, header and tag included. Default 1,200. */
  readonly maxDatagramBytes?: number;
  /** The largest message once its fragments are joined. Default 64 KiB. */
  readonly maxMessageBytes?: number;
  /** Fragments in flight before an acknowledgement, at most. Default 32. */
  readonly window?: number;
  /** The reliability layer's timings, shortened by tests only. */
  readonly timing?: DatagramTiming;
}

/** A transport error made to read as a sentence. */
function readErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** An abort's reason as the error it throws. */
function readAbortError(reason: unknown): Error {
  return reason instanceof Error ? reason : new Error(String(reason));
}

/** A connected UDP socket as Bun gives it, as this facet uses it. */
interface ConnectedUdpSocket {
  send: (data: Uint8Array) => boolean;
  close: () => void;
}

/** Whether the info line about the binding being experimental was logged in this process. */
let announced = false;

/**
 * Whether this is the first `udp` connection of the process, for the one
 * info line that says the binding is experimental.
 */
export function firstUdpConnection(): boolean {
  if (announced) {
    return false;
  }
  announced = true;
  return true;
}

/**
 * A UDP socket connected to `address:port`: Bun's, or `node:dgram`'s when
 * the receive buffer is sized. Nothing changes on the wire.
 */
async function connectedSocket(
  address: string,
  port: number,
  recvBufferBytes: number | undefined,
  receive: (bytes: Uint8Array) => void,
): Promise<ConnectedUdpSocket> {
  if (recvBufferBytes === undefined) {
    return await Bun.udpSocket({
      connect: { hostname: address, port },
      socket: {
        data: (_socket, data) =>
          receive(
            new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
          ),
        error: (_socket, error) => {
          // An ICMP port-unreachable arrives here: the peer is not
          // listening (now). The session's retransmission decides.
          void error;
        },
      },
    });
  }
  const dgram = await import("node:dgram");
  const socket = dgram.createSocket(address.includes(":") ? "udp6" : "udp4");
  socket.on("message", (data) =>
    receive(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)),
  );
  // A datagram's failure is loss, which the session repairs.
  socket.on("error", () => {});
  await new Promise<void>((resolve, reject) => {
    socket.once("error", reject);
    socket.connect(port, address, () => {
      socket.off("error", reject);
      resolve();
    });
  });
  socket.setRecvBufferSize(recvBufferBytes);
  return {
    send: (data) => {
      socket.send(data);
      return true;
    },
    close: () => socket.close(),
  };
}

/**
 * Opens one connection to `endpoint`: a connected socket, a fresh
 * connection id, and a session over it. Nothing is exchanged yet: the
 * session's padded `hello` is the first datagram.
 */
export async function dialUdpChannel(
  endpoint: UdpEndpoint,
  context: Pick<ExecuteOpenContext, "signal">,
  options: Omit<UdpFacetOptions, "endpoint" | "url"> & {
    /** The socket's receive buffer, in bytes: set, the socket is `node:dgram`'s. */
    readonly recvBufferBytes?: number;
    /** What the far side is, in a stateless reset's reason. Default `"executor"`. */
    readonly peer?: "executor" | "worker";
  },
): Promise<DuplexSession> {
  if (context.signal.aborted) {
    throw readAbortError(context.signal.reason);
  }
  let address: string;
  try {
    // A connected socket takes an address, not a name.
    address = (await Bun.dns.lookup(endpoint.hostname))[0]!.address;
  } catch (error) {
    throw new ProviderError(
      `could not open a session to ${endpoint.label}: its host does not resolve: ${readErrorMessage(error)}`,
      "transient",
    );
  }
  const inbox = new DatagramInbox();
  const { promise: closed, resolve: settleClosed } =
    Promise.withResolvers<TransportClose>();
  let ended = false;
  let socket: ConnectedUdpSocket | undefined;
  let reset: Uint8Array | undefined;
  const connId = newConnId();
  const finish = (close: TransportClose): void => {
    if (ended) {
      return;
    }
    ended = true;
    inbox.end();
    socket?.close();
    settleClosed(close);
  };
  const link: DatagramLink = {
    connId,
    maxDatagramBytes: options.maxDatagramBytes ?? UDP_LIMITS.maxDatagramBytes,
    maxMessageBytes: options.maxMessageBytes ?? UDP_LIMITS.maxMessageBytes,
    window: options.window ?? UDP_LIMITS.window,
    expectReset: (token) => {
      reset = token;
    },
    fail: (reason) => finish({ clean: false, reason }),
    ...(options.timing === undefined ? {} : { timing: options.timing }),
  };
  const receive = (bytes: Uint8Array): void => {
    const asReset = readResetDatagram(bytes);
    if (asReset !== undefined) {
      // Only the token the verified welcome carried ends the session;
      // anything else is noise, and dropped.
      if (
        reset !== undefined &&
        sameToken(asReset.connId, connId) &&
        sameToken(asReset.token, reset)
      ) {
        finish({
          clean: false,
          reason: `the ${options.peer ?? "executor"} does not hold this session (a stateless reset)`,
        });
      }
      return;
    }
    inbox.push(bytes.slice());
  };
  try {
    socket = await connectedSocket(
      address,
      endpoint.port,
      options.recvBufferBytes,
      receive,
    );
  } catch (error) {
    throw new ProviderError(
      `could not open a session to ${endpoint.label}: ${readErrorMessage(error)}`,
      "transient",
    );
  }
  const onAbort = (): void => finish({ clean: false, reason: "aborted" });
  context.signal.addEventListener("abort", onAbort, { once: true });
  void closed.finally(() =>
    context.signal.removeEventListener("abort", onAbort),
  );
  const session: WithDatagramLink<DuplexSession> = {
    label: endpoint.label,
    send: async (frame) => {
      if (ended) {
        throw new Error(`the connection to ${endpoint.label} is closed`);
      }
      // `false` is a datagram the kernel would not queue: loss, which the
      // session's retransmission repairs.
      socket!.send(frame);
    },
    frames: inbox,
    closed,
    // UDP has no close of its own: the session's `close` message carries it.
    close: async () => finish({ clean: true }),
    bufferedBytes: () => 0,
    [DATAGRAM_LINK]: link,
  };
  return session;
}

/**
 * Builds the facet for one endpoint. Every session is sealed, loopback
 * included: UDP has no TLS here. A session whose connection is lost (a
 * stateless reset, or a frame never acknowledged) is resumed on a new
 * connection id to the same endpoint.
 */
export function udpFacet(options: UdpFacetOptions): ExecuteFacet {
  const maxMessageBytes = options.maxMessageBytes ?? UDP_LIMITS.maxMessageBytes;
  const capabilities: TransportCapabilities = Object.freeze({
    binding: "udp",
    shape: "session",
    direction: "forward",
    streaming: true,
    duplex: true,
    // What the datagrams are; the session makes them ordered and reliable.
    ordered: false,
    reliable: false,
    flowControl: true,
    maxFrameBytes: maxMessageBytes,
    maxMessageBytes,
    encoding: "binary",
    confidential: false,
    resumable: true,
    maxDurationMs: UDP_MAX_DURATION_MS,
  } satisfies TransportCapabilities);
  const dial = {
    ...(options.maxDatagramBytes === undefined
      ? {}
      : { maxDatagramBytes: options.maxDatagramBytes }),
    maxMessageBytes,
    ...(options.window === undefined ? {} : { window: options.window }),
    ...(options.timing === undefined ? {} : { timing: options.timing }),
  };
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
      const parsed = parseUdpUrl(context.endpoint.url);
      if (!parsed.ok) {
        throw new ProviderError(
          `the endpoint is not a udp URL: ${parsed.reason}`,
          "misconfigured",
        );
      }
      return await dialUdpChannel(parsed.endpoint, context, dial);
    },
  } satisfies ExecuteFacet);
}
