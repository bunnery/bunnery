import type {
  DuplexSession,
  ExecuteFacet,
  ExecuteOpenContext,
  TransportCapabilities,
  TransportClose,
} from "../../provider/index";
import type {
  DatagramLink,
  DatagramResetTokens,
  DatagramTiming,
  WithDatagramLink,
} from "../../remote/protocol/datagram";
import type { UdpEndpoint } from "./socket";
import { ProviderError } from "../../provider/index";
import {
  connIdKey,
  connIdOf,
  DATAGRAM_LINK,
  datagramResetOf,
  encodeResetDatagram,
  HELLO_DATAGRAM_BYTES,
  readResetDatagram,
  RESET_DATAGRAM_BYTES,
} from "../../remote/protocol/datagram";
import {
  DatagramInbox,
  parseUdpUrl,
  sendDatagram,
  UDP_LIMITS,
  UDP_MAX_DURATION_MS,
} from "./socket";

/**
 * The experimental `udp-reverse` execute facet: the worker binds one UDP
 * socket, and each connection id an executor opens there with its padded
 * `hello` is one session, one sealed binary frame per datagram, as on
 * `udp`. The session makes it reliable; this routes datagrams by
 * connection id, answers a resent `hello` with the same `welcome`, and an
 * unknown connection id with one stateless reset. What `udpListen`
 * configures, and what a target's plain `listen: "udp://…"` uses.
 */

/** A connection silent this long is forgotten: its executor sends a heartbeat at least every 25 s. */
const IDLE_FORGET_MS = 90_000;

/** How often the forgotten connections are swept. */
const SWEEP_MS = 15_000;

/**
 * The most connection ids held at once. A `hello` beyond it is dropped:
 * each costs state before its MAC is checked, so a flood of padded hellos
 * cannot grow the table without bound.
 */
const MAX_CONNECTIONS = 4096;

/** The key, on the facet, of the executor names its provider accepts. */
export const LISTEN_EXECUTORS: unique symbol = Symbol.for(
  "@bunnery/jobs.remote.listen-executors",
);

/** Whether a value is a string. */
function isString(value: unknown): value is string {
  return typeof value === "string";
}

/** Whether a value is a list of strings. */
function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every(isString);
}

/** The executor names a listening facet accepts, when its provider names them. */
export function listenExecutorsOf(
  facet: object,
): readonly string[] | undefined {
  if (!(LISTEN_EXECUTORS in facet)) return undefined;
  const value = facet[LISTEN_EXECUTORS];
  return isStringList(value) ? value : undefined;
}

/** What the listening facet takes. */
export interface UdpListenFacetOptions {
  /** Where to listen. */
  readonly endpoint: UdpEndpoint;
  /**
   * The address as given, when the provider names its own (`udpListen`):
   * the facet then locates itself. Unset for a target's own `listen`.
   */
  readonly url?: string;
  /** The executor names accepted, when the provider names them. */
  readonly executors?: readonly string[];
  /** The largest datagram it sends, header and tag included. Default 1,200. */
  readonly maxDatagramBytes?: number;
  /** The largest message once its fragments are joined. Default 64 KiB. */
  readonly maxMessageBytes?: number;
  /** Fragments in flight before an acknowledgement, at most. Default 32. */
  readonly window?: number;
  /** The reliability layer's timings, shortened by tests only. */
  readonly timing?: DatagramTiming;
}

/**
 * The reason an address is not one the UDP listener takes, or `undefined`
 * when it is: a `udp:` URL, and no `tls`.
 */
export function udpListenUrlProblem(
  url: string | URL,
  tls: object | undefined,
): string | undefined {
  const parsed = parseUdpUrl(url);
  if (!parsed.ok) {
    return `listen: ${parsed.reason}`;
  }
  if (tls !== undefined) {
    return "listen takes no tls on udp:: a udp session is sealed with the secret";
  }
  return undefined;
}

/** The bound socket, as the facet uses it. */
interface ListeningSocket {
  send: (data: Uint8Array, port: number, address: string) => void;
  close: () => void;
}

/** What one connection id keeps. */
interface Connection {
  /** Its datagrams, for the session. */
  readonly inbox: DatagramInbox;
  /** Where its datagrams come from, and its answers go. Moves on a NAT rebinding. */
  address: { address: string; port: number };
  /** The bytes of the `hello` that opened it, to recognise its resends. */
  readonly hello: Uint8Array;
  /** The first datagram sent back: the `welcome` (or a refusal), sent again for a resent `hello`. */
  answer: Uint8Array | undefined;
  /** When it was last heard from, epoch ms. */
  seen: number;
  /** Settles once, when the session's channel ends. */
  readonly closed: PromiseWithResolvers<TransportClose>;
  /** Set once its channel has ended. */
  ended: boolean;
}

/** Whether two byte arrays are equal. */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let index = 0; index < a.length; index++) {
    if (a[index] !== b[index]) {
      return false;
    }
  }
  return true;
}

/** A transport error made to read as a sentence. */
function readErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Listens until `signal` aborts, yielding one session per connection id
 * an executor opens with its padded `hello`. Stopping refuses new
 * connection ids; the socket closes once the sessions already yielded have
 * ended, since the worker owns them.
 */
async function* accept(
  endpoint: UdpEndpoint,
  signal: AbortSignal,
  tokens: DatagramResetTokens | undefined,
  link: Omit<DatagramLink, "connId" | "fail">,
): AsyncGenerator<DuplexSession> {
  let address: string;
  try {
    address = (await Bun.dns.lookup(endpoint.hostname))[0]!.address;
  } catch (error) {
    throw new ProviderError(
      `could not listen on ${endpoint.label}: its host does not resolve: ${readErrorMessage(error)}`,
      "transient",
    );
  }
  const connections = new Map<string, Connection>();
  /** The address each frame came from, for the session's `authentic` call. */
  const origins = new WeakMap<Uint8Array, { address: string; port: number }>();
  const ready: DuplexSession[] = [];
  let wake: (() => void) | undefined;
  let socket: ListeningSocket | undefined;
  let stopping = false;
  let closedSocket = false;
  /** The idle sweep, started once the handlers below exist. */
  let sweep: ReturnType<typeof setInterval> | undefined;

  const closeSocket = (): void => {
    if (!closedSocket) {
      closedSocket = true;
      clearInterval(sweep);
      socket?.close();
    }
  };
  const forget = (
    key: string,
    connection: Connection,
    close: TransportClose,
  ) => {
    if (connection.ended) {
      return;
    }
    connection.ended = true;
    connection.inbox.end();
    connections.delete(key);
    connection.closed.resolve(close);
    if (stopping && connections.size === 0) {
      closeSocket();
    }
  };

  /** Opens the session of a new connection id, from its `hello`. */
  const open = async (
    connId: Uint8Array,
    hello: Uint8Array,
    from: { address: string; port: number },
  ): Promise<void> => {
    const key = connIdKey(connId);
    const connection: Connection = {
      inbox: new DatagramInbox(),
      address: from,
      hello,
      answer: undefined,
      seen: Date.now(),
      closed: Promise.withResolvers<TransportClose>(),
      ended: false,
    };
    connections.set(key, connection);
    connection.inbox.push(hello);
    const token =
      tokens === undefined
        ? undefined
        : (await tokens(connId)).toBase64({
            alphabet: "base64url",
            omitPadding: true,
          });
    if (connection.ended) {
      return;
    }
    const label = `udp://${from.address}:${from.port}`;
    const session: WithDatagramLink<DuplexSession> = {
      label,
      send: (frame: Uint8Array): Promise<void> => {
        if (connection.ended) {
          return Promise.reject(
            new Error(`the connection from ${label} is closed`),
          );
        }
        connection.answer ??= frame;
        socket?.send(
          frame,
          connection.address.port,
          connection.address.address,
        );
        return Promise.resolve();
      },
      frames: connection.inbox,
      closed: connection.closed.promise,
      // UDP has no close of its own: the session's `close` message carries it.
      close: async () => forget(key, connection, { clean: true }),
      bufferedBytes: () => 0,
      [DATAGRAM_LINK]: {
        ...link,
        connId,
        helloBytes: hello.length,
        ...(token === undefined ? {} : { resetToken: token }),
        authentic: (frame: Uint8Array) => {
          const origin = origins.get(frame);
          if (origin !== undefined) {
            // The executor's address moved (a NAT rebinding): answer it there.
            connection.address = origin;
          }
        },
        fail: (reason: string) =>
          forget(key, connection, { clean: false, reason }),
      } satisfies DatagramLink,
    };
    ready.push(session);
    const woken = wake;
    wake = undefined;
    woken?.();
  };

  const reset = async (
    connId: Uint8Array,
    port: number,
    to: string,
  ): Promise<void> => {
    const token = await tokens!(connId);
    socket?.send(encodeResetDatagram(connId, token), port, to);
  };

  const receive = (data: Uint8Array, port: number, from: string): void => {
    if (closedSocket || readResetDatagram(data) !== undefined) {
      // A listener never acts on a reset: it holds the keys.
      return;
    }
    const connId = connIdOf(data);
    if (connId === undefined) {
      return;
    }
    const key = connIdKey(connId);
    const connection = connections.get(key);
    const handshake = (data[3]! & 0x04) !== 0;
    if (connection === undefined) {
      if (stopping) {
        return;
      }
      if (handshake) {
        // A hello shorter than the padding is dropped: an answer to it
        // could be larger than what asked, which spoofed sources abuse.
        if (
          data.length >= HELLO_DATAGRAM_BYTES &&
          connections.size < MAX_CONNECTIONS
        ) {
          void open(connId.slice(), data.slice(), {
            address: from,
            port,
          }).catch(() => {});
        }
        return;
      }
      if (tokens !== undefined && data.length >= RESET_DATAGRAM_BYTES) {
        void reset(connId.slice(), port, from).catch(() => {});
      }
      return;
    }
    if (handshake) {
      // The same hello again: its answer was lost.
      if (
        connection.answer !== undefined &&
        sameBytes(data, connection.hello)
      ) {
        socket?.send(connection.answer, port, from);
      }
      return;
    }
    connection.seen = Date.now();
    const frame = data.slice();
    origins.set(frame, { address: from, port });
    connection.inbox.push(frame);
  };

  sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, connection] of connections) {
      if (now - connection.seen > IDLE_FORGET_MS) {
        // The executor resumes its session on a new connection id.
        forget(key, connection, {
          clean: false,
          reason: `nothing heard for ${IDLE_FORGET_MS / 1000} s`,
        });
      }
    }
  }, SWEEP_MS);
  sweep.unref?.();

  try {
    const bound = await Bun.udpSocket({
      hostname: address,
      port: endpoint.port,
      socket: {
        data: (_socket, data, fromPort, fromAddress) =>
          receive(
            new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
            fromPort,
            fromAddress,
          ),
        error: () => {
          // A datagram's failure is loss, which the sessions repair.
        },
      },
    });
    socket = {
      send: (data, toPort, toAddress) =>
        sendDatagram(bound, data, toPort, toAddress, () => {}),
      close: () => bound.close(),
    };
  } catch (error) {
    clearInterval(sweep);
    throw new ProviderError(
      `could not listen on ${endpoint.label}: ${readErrorMessage(error)}`,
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
      yield next;
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
    stopping = true;
    // Sessions not handed to the worker end here; the ones it holds carry
    // on, and the socket closes after the last.
    for (const session of ready.splice(0)) {
      await session.close().catch(() => {});
    }
    if (connections.size === 0) {
      closeSocket();
    }
  }
}

/**
 * Builds the listening facet. Every session is sealed, loopback included:
 * UDP has no TLS here. An executor whose connection is lost dials in again
 * on a new connection id and resumes its session.
 */
export function udpListenFacet(options: UdpListenFacetOptions): ExecuteFacet {
  const maxMessageBytes = options.maxMessageBytes ?? UDP_LIMITS.maxMessageBytes;
  const capabilities: TransportCapabilities = Object.freeze({
    binding: "udp-reverse",
    shape: "session",
    direction: "reverse",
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
  const link = {
    maxDatagramBytes: options.maxDatagramBytes ?? UDP_LIMITS.maxDatagramBytes,
    maxMessageBytes,
    window: options.window ?? UDP_LIMITS.window,
    ...(options.timing === undefined ? {} : { timing: options.timing }),
  };
  const own = options.url;
  return Object.freeze({
    capabilities,
    ...(options.executors === undefined
      ? {}
      : { [LISTEN_EXECUTORS]: Object.freeze([...options.executors]) }),
    ...(own === undefined
      ? {}
      : {
          // Its own address: a target with this provider names none.
          locate: async () => ({ url: own, label: options.endpoint.label }),
        }),
    listen: (context: ExecuteOpenContext): AsyncIterable<DuplexSession> =>
      accept(options.endpoint, context.signal, datagramResetOf(context), link),
  } satisfies ExecuteFacet);
}
