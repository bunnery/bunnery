/**
 * `serveUdp`: a remote executor served over UDP, experimental. One socket,
 * every session on it told apart by the connection id its datagrams carry,
 * one sealed binary frame per datagram. The session makes it reliable; this
 * routes datagrams, answers an unknown connection id with a stateless reset,
 * and serves `/healthz` and `/readyz` over HTTP, since a platform's health
 * check cannot speak UDP. The gateway's side is `udpExecute` (or a worker's
 * `udp:` URL).
 *
 * Bun only: it uses `Bun.udpSocket` (or `node:dgram` when the receive
 * buffer is sized), and `Bun.serve` for the health port.
 */

import type { DatagramLink, WithDatagramLink } from "../protocol/datagram";
import type { ExecutorSessionIO, RemoteExecutor } from "../executor/types";
import type { Server } from "bun";
import {
  DatagramInbox,
  datagramOptionsProblem,
  sendDatagram,
  UDP_DEFAULT_PORT,
  UDP_LIMITS,
} from "../../providers/udp/socket";
import { ConfigError } from "../../shared/errors";
import { readExecutorDialer } from "../executor/dial";
import {
  connIdKey,
  connIdOf,
  DATAGRAM_LINK,
  encodeResetDatagram,
  HELLO_DATAGRAM_BYTES,
  readResetDatagram,
  RESET_DATAGRAM_BYTES,
} from "../protocol/datagram";

/** Options for {@link serveUdp}. */
export interface ServeUdpOptions {
  /** The UDP port to listen on. Default `7443`. `0` lets the system choose one; read it back from `port`. */
  port?: number;
  /** The address to listen on. Defaults to `"0.0.0.0"`, every IPv4 interface. */
  hostname?: string;
  /**
   * Required: a TCP port for an HTTP server answering `/healthz` and
   * `/readyz`, for a load balancer's or a platform's health checks, which
   * cannot reach a UDP executor. `0` lets the system choose.
   */
  healthPort: number;
  /**
   * The largest datagram it sends, header and tag included, from 1,200 to
   * 1,452. Default 1,200, which crosses any path that carries IPv6. It
   * accepts datagrams up to 1,452 whatever this is.
   */
  maxDatagramBytes?: number;
  /**
   * The socket's receive buffer, in bytes, for a server that takes many
   * datagrams at once. Set, the socket is `node:dgram`'s, whose
   * `setRecvBufferSize` sizes it (the kernel may cap it); unset, Bun's own
   * UDP socket with the system's default.
   */
  recvBufferBytes?: number;
}

/** A running UDP executor server. */
export interface RemoteUdpServer {
  /** The UDP port it listens on (the one the system chose for `0`). */
  readonly port: number;
  /** The address it listens on. */
  readonly hostname: string;
  /** The health server's TCP port (the one the system chose for `0`). */
  readonly healthPort: number;
  /**
   * Stops listening and ends every session: each is sent `close` with
   * `DRAINING`, and attempts already running carry on (their gateways ask
   * about them on their next session). `force` drops them at once.
   */
  stop: (force?: boolean) => Promise<void>;
}

/** A connection silent this long is forgotten: its gateway sends a heartbeat at least every 25 s. */
const IDLE_FORGET_MS = 90_000;

/** How often the forgotten connections are swept. */
const SWEEP_MS = 15_000;

/** How long `stop()` waits for the sessions' `close` to be acknowledged. */
const STOP_GRACE_MS = 2_000;

/** What one connection id keeps. */
interface Connection {
  /** Its datagrams, for the session. */
  readonly inbox: DatagramInbox;
  /** Where its datagrams come from, and its answers go. Moves on a NAT rebinding. */
  address: { address: string; port: number };
  /** The bytes of the `hello` that opened it, to recognise its resends. */
  readonly hello: Uint8Array;
  /** The first datagram sent back: the `welcome`, sent again for a resent `hello`. */
  welcome: Uint8Array | undefined;
  /** When it was last heard from, epoch ms. */
  seen: number;
  /** Ends the session the executor serves on it. */
  end?: (code?: string) => Promise<void>;
  /** Set once its channel is closed. */
  closed: boolean;
}

/** The socket both kinds give, as the server uses it. */
interface ServerSocket {
  readonly port: number;
  send: (data: Uint8Array, port: number, address: string) => void;
  close: () => void;
}

/** A port: a whole number from 0 to 65535, or a `ConfigError` naming it. */
function readPort(value: unknown, key: string): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 65_535
  ) {
    throw new ConfigError(
      `serveUdp(): ${key} must be a whole number from 0 to 65535, not ${JSON.stringify(value)}`,
    );
  }
  return value;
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

/** Opens the socket: Bun's, or `node:dgram`'s with a sized receive buffer. */
async function openSocket(
  hostname: string,
  port: number,
  recvBufferBytes: number | undefined,
  receive: (data: Uint8Array, port: number, address: string) => void,
  /** Told of a datagram's failure: loss, which the sessions repair, so the socket keeps serving. */
  lost: (error: Error) => void,
): Promise<ServerSocket> {
  if (recvBufferBytes === undefined) {
    const socket = await Bun.udpSocket({
      hostname,
      port,
      socket: {
        data: (_socket, data, fromPort, fromAddress) =>
          receive(
            new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
            fromPort,
            fromAddress,
          ),
        // A gone peer's ICMP port-unreachable arrives here (its worker exited);
        // without a handler it is an uncaught error that ends the process.
        // Bun calls it with the error alone, though its types say
        // `(socket, error)` (oven-sh/bun#46052): either is read.
        error: (...args: readonly object[]) =>
          lost(
            args.find((arg): arg is Error => arg instanceof Error) ??
              new Error("a UDP peer is unreachable"),
          ),
      },
    });
    return {
      port: socket.port,
      send: (data, toPort, toAddress) =>
        sendDatagram(socket, data, toPort, toAddress, lost),
      close: () => socket.close(),
    };
  }
  const dgram = await import("node:dgram");
  const socket = dgram.createSocket(hostname.includes(":") ? "udp6" : "udp4");
  socket.on("message", (data, info) =>
    receive(
      new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      info.port,
      info.address,
    ),
  );
  // A datagram's failure is loss, which the sessions repair.
  socket.on("error", lost);
  await new Promise<void>((resolve, reject) => {
    socket.once("error", reject);
    socket.bind(port, hostname, () => {
      socket.off("error", reject);
      resolve();
    });
  });
  socket.setRecvBufferSize(recvBufferBytes);
  return {
    port: socket.address().port,
    send: (data, toPort, toAddress) =>
      socket.send(data, toPort, toAddress, (error) => {
        if (error) {
          // As `sendDatagram` does (oven-sh/bun#51866): once more, then lost.
          socket.send(data, toPort, toAddress, (again) => {
            if (again) {
              lost(again);
            }
          });
        }
      }),
    close: () => socket.close(),
  };
}

/**
 * Serves a remote executor over UDP, experimental: each connection id is
 * one session (`hello`, `welcome`, then invokes, progress, logs, outcomes
 * and heartbeats in both directions), as `acceptSession` serves it, with
 * every frame after the handshake sealed, loopback included.
 *
 * What it takes care of: sessions told apart by connection id, so one
 * survives its gateway's address changing (a NAT rebinding); a resent
 * `hello` answered with the same `welcome`; a datagram for a connection id
 * it does not hold answered with one stateless reset, no larger than the
 * datagram, so the gateway opens a new session at once rather than
 * retransmitting into silence; a datagram that does not open dropped
 * without a word; and the health server.
 *
 * Experimental: tested on loopback only; its secure channel is this
 * package's own and wants review; no path-MTU discovery (datagrams stay at
 * `maxDatagramBytes`); and no forward secrecy (the session keys come from
 * the shared secret).
 *
 * ```ts
 * import { createRemoteExecutor } from "@bunnery/jobs/remote";
 * import { serveUdp } from "@bunnery/jobs/remote/serve";
 *
 * const executor = createRemoteExecutor({ secret: process.env.BUN_JOBS_SECRET!, handlers });
 * const server = await serveUdp(executor, { port: 7443, healthPort: 8080 });
 * console.log(`executor at udp://localhost:${server.port}`);
 * ```
 *
 * @throws {ConfigError} for an unusable option, before anything listens.
 */
export async function serveUdp(
  executor: RemoteExecutor,
  options: ServeUdpOptions,
): Promise<RemoteUdpServer> {
  const dialer = readExecutorDialer(executor);
  if (
    typeof executor !== "function" ||
    typeof executor.acceptSession !== "function" ||
    dialer === undefined
  ) {
    throw new ConfigError(
      "serveUdp(): the first argument is the executor createRemoteExecutor() returns",
    );
  }
  if (options === null || typeof options !== "object") {
    throw new ConfigError(
      "serveUdp(): options must be an object, with healthPort",
    );
  }
  if (options.healthPort === undefined) {
    throw new ConfigError(
      "serveUdp(): healthPort is required: a platform's health check cannot reach a UDP executor, so /healthz and /readyz are served over HTTP on it",
    );
  }
  const port = readPort(options.port ?? UDP_DEFAULT_PORT, "port");
  const healthPort = readPort(options.healthPort, "healthPort");
  const hostname = options.hostname ?? "0.0.0.0";
  if (typeof hostname !== "string" || hostname.length === 0) {
    throw new ConfigError("serveUdp(): hostname must be a non-empty string");
  }
  const problem = datagramOptionsProblem({
    maxDatagramBytes: options.maxDatagramBytes,
  });
  if (problem !== undefined) {
    throw new ConfigError(`serveUdp(): ${problem}`);
  }
  const maxDatagramBytes =
    options.maxDatagramBytes ?? UDP_LIMITS.maxDatagramBytes;
  const recvBufferBytes = options.recvBufferBytes;
  if (
    recvBufferBytes !== undefined &&
    (typeof recvBufferBytes !== "number" ||
      !Number.isInteger(recvBufferBytes) ||
      recvBufferBytes < 65_536 ||
      recvBufferBytes > 0x7f_ff_ff_ff)
  ) {
    throw new ConfigError(
      `serveUdp(): recvBufferBytes must be a whole number of bytes from 65536 to 2147483647, not ${JSON.stringify(recvBufferBytes)}`,
    );
  }

  const connections = new Map<string, Connection>();
  /** The address each frame came from, for the session's `authentic` call. */
  const origins = new WeakMap<Uint8Array, { address: string; port: number }>();
  /** Set once `stop()` began: no new session is opened. */
  let draining = false;
  /** Set once the socket is closing: nothing more is read. */
  let stopping = false;
  let announced = false;
  let socket: ServerSocket | undefined;

  /** Answers a datagram for a connection id this server does not hold. */
  const reset = async (
    connId: Uint8Array,
    port: number,
    address: string,
  ): Promise<void> => {
    const token = await dialer.resetToken(connId);
    socket?.send(encodeResetDatagram(connId, token), port, address);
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
      welcome: undefined,
      seen: Date.now(),
      closed: false,
    };
    connections.set(key, connection);
    connection.inbox.push(hello);
    const token = (await dialer.resetToken(connId)).toBase64({
      alphabet: "base64url",
      omitPadding: true,
    });
    if (!announced) {
      announced = true;
      dialer.log(
        "info",
        "The udp binding is experimental: tested on loopback only, with a secure channel of its own that wants review, no path-MTU discovery and no forward secrecy",
      );
    }
    const link: DatagramLink = {
      connId,
      maxDatagramBytes,
      maxMessageBytes: UDP_LIMITS.maxMessageBytesMax,
      window: UDP_LIMITS.window,
      helloBytes: hello.length,
      resetToken: token,
      authentic: (frame) => {
        const origin = origins.get(frame);
        if (origin !== undefined) {
          // The gateway's address moved (a NAT rebinding): answer it there.
          connection.address = origin;
        }
      },
      fail: () => {
        connection.closed = true;
        connection.inbox.end();
      },
    };
    const label = `udp://${from.address}:${from.port}`;
    const io: WithDatagramLink<ExecutorSessionIO> = {
      capabilities: {
        encoding: "binary",
        maxFrameBytes: UDP_LIMITS.maxMessageBytesMax,
        confidential: false,
      },
      label,
      send: async (frame) => {
        if (connection.closed) {
          throw new Error(`the connection from ${label} is closed`);
        }
        connection.welcome ??= frame;
        socket?.send(
          frame,
          connection.address.port,
          connection.address.address,
        );
      },
      frames: connection.inbox,
      close: async () => {
        connection.closed = true;
        connection.inbox.end();
        connections.delete(key);
      },
      [DATAGRAM_LINK]: link,
    };
    const session = executor.acceptSession(io);
    connection.end = (code) => session.close({ code: code ?? "DRAINING" });
  };

  const receive = (data: Uint8Array, port: number, address: string): void => {
    if (stopping || readResetDatagram(data) !== undefined) {
      // An executor never acts on a reset.
      return;
    }
    const connId = connIdOf(data);
    if (connId === undefined) {
      return;
    }
    const connection = connections.get(connIdKey(connId));
    const handshake = (data[3]! & 0x04) !== 0;
    if (connection === undefined) {
      if (draining) {
        return;
      }
      if (handshake) {
        // A hello shorter than the padding is refused: an answer to it
        // could be larger than what asked, which spoofed sources abuse.
        if (data.length >= HELLO_DATAGRAM_BYTES) {
          void open(connId.slice(), data.slice(), { address, port }).catch(
            () => {},
          );
        }
        return;
      }
      if (data.length >= RESET_DATAGRAM_BYTES) {
        void reset(connId.slice(), port, address).catch(() => {});
      }
      return;
    }
    if (handshake) {
      // The same hello again: its welcome was lost.
      if (
        connection.welcome !== undefined &&
        sameBytes(data, connection.hello)
      ) {
        socket?.send(connection.welcome, port, address);
      }
      return;
    }
    connection.seen = Date.now();
    const frame = data.slice();
    origins.set(frame, { address, port });
    connection.inbox.push(frame);
  };

  socket = await openSocket(hostname, port, recvBufferBytes, receive, (error) =>
    dialer.log(
      "debug",
      "A UDP datagram was lost: its peer is gone or unreachable",
      {
        error,
      },
    ),
  );

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, connection] of connections) {
      if (now - connection.seen > IDLE_FORGET_MS) {
        // Its session is kept for a resume, on a new connection id.
        connection.closed = true;
        connection.inbox.end();
        connections.delete(key);
      }
    }
  }, SWEEP_MS);
  sweep.unref?.();

  let health: Server<undefined>;
  try {
    health = Bun.serve({
      port: healthPort,
      hostname,
      fetch(request) {
        const { pathname } = new URL(request.url);
        if (pathname !== "/healthz" && pathname !== "/readyz") {
          return new Response(null, { status: 404 });
        }
        return executor(new Request(request.url, { method: "GET" }));
      },
    });
  } catch (error) {
    clearInterval(sweep);
    socket.close();
    throw error;
  }

  let stopped: Promise<void> | undefined;
  return {
    port: socket.port,
    hostname,
    healthPort: health.port ?? healthPort,
    stop: (force = false) => {
      stopped ??= (async () => {
        draining = true;
        const live = [...connections.values()];
        if (!force) {
          await Promise.all(
            live.map(async (connection) => {
              await connection.end?.().catch(() => {});
            }),
          );
          // The close goes out and is acknowledged on the socket.
          await Bun.sleep(Math.min(STOP_GRACE_MS, live.length > 0 ? 200 : 0));
        }
        stopping = true;
        clearInterval(sweep);
        for (const connection of live) {
          connection.closed = true;
          connection.inbox.end();
        }
        connections.clear();
        socket?.close();
        await health.stop(force);
      })();
      return stopped;
    },
  };
}
