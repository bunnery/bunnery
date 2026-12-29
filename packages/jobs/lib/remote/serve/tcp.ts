/**
 * `serveTcp`: a remote executor served over TCP, TLS or a Unix socket, one
 * session per connection, binary frames behind a 4-byte length. The
 * gateway's side is `tcpExecute` (or a worker's `tcp+tls:`, `tcp:` or
 * `unix:` URL).
 *
 * Bun only: it uses `Bun.listen`, and `Bun.serve` for the health port.
 */

import type { RemoteExecutor } from "../executor/types";
import type { ServeHttpTlsOptions } from "./index";
import type { Server, Socket, TCPSocketListener } from "bun";
import process from "node:process";
import {
  FrameInbox,
  FrameReader,
  FrameWriter,
  isLoopbackHost,
  TCP_ALPN,
  TCP_DEFAULT_PORT,
  TCP_MAX_BUFFERED_BYTES,
  TCP_MAX_FRAME_BYTES,
} from "../../providers/tcp/socket";
import { ConfigError } from "../../shared/errors";

/** Options for {@link serveTcp}. */
export interface ServeTcpOptions {
  /**
   * The port to listen on. Defaults to the `PORT` environment variable, else
   * `7443`. `0` lets the system choose one; read it back from `port`.
   * Not with `unix`.
   */
  port?: number;
  /** The address to listen on. Defaults to `"0.0.0.0"`, every interface. Not with `unix`. */
  hostname?: string;
  /**
   * Listen on a Unix socket at this path instead of a port: a sidecar on the
   * same machine, whose filesystem permissions are the access control. A
   * Linux abstract name (`"\0bun-jobs"`) works too, but has no `unix:` URL a
   * worker can dial yet. An existing file at the path is not removed.
   */
  unix?: string;
  /**
   * Serve TLS with this certificate (`tcp+tls://`). `ca` set requires mutual
   * TLS: a connection without a client certificate it signed is refused.
   * Unset, plain TCP: every frame after the handshake is then sealed with
   * AES-256-GCM, except on a loopback connection.
   */
  tls?: ServeHttpTlsOptions;
  /**
   * A port for an HTTP server answering `/healthz` and `/readyz`, for a load
   * balancer's or a platform's health checks, which cannot speak the
   * session protocol. `0` lets the system choose. Unset, no health server.
   */
  healthPort?: number;
  /**
   * The most bytes one connection queues for the network before a frame to
   * that gateway is refused and its session ended: a gateway that reads
   * slower than the executor sends. Default 4 MiB (`4_194_304`).
   */
  maxBufferedBytes?: number;
  /**
   * The largest frame accepted from a gateway, in bytes. A length above it
   * closes the connection. Default 16 MiB (`16_777_216`).
   */
  maxFrameBytes?: number;
}

/** A running TCP executor server. */
export interface RemoteTcpServer {
  /**
   * What a worker's `url` names: `tcp+tls://localhost:7443`,
   * `tcp://localhost:7443` or `unix:///run/executor.sock` (with the host it
   * is reached by in place of `localhost`).
   */
  readonly url: URL;
  /** The port it listens on (the one the system chose for `0`); unset on a Unix socket. */
  readonly port: number | undefined;
  /** The health server, when `healthPort` was given: its `/healthz` URL's base and its port. */
  readonly health: { readonly url: URL; readonly port: number } | undefined;
  /**
   * Stops listening and ends every session: each is sent `close` with
   * `DRAINING`, and attempts already running carry on (their gateways ask
   * about them on their next session). `force` cuts the connections at once.
   */
  stop: (force?: boolean) => Promise<void>;
}

/** How long a session's connection waits for its queue to empty and the gateway's FIN before it is cut. */
const CLOSE_GRACE_MS = 2_000;

/** The TCP keep-alive delay: a backstop under the protocol's heartbeat. */
const KEEPALIVE_MS = 10_000;

/** What each connection keeps. */
interface Connection {
  /** Rebuilds frames from the stream. */
  reader: FrameReader;
  /** The outbound queue, once the connection can carry frames. */
  writer?: FrameWriter;
  /** The gateway's frames, for the session. */
  inbox?: FrameInbox;
  /** Ends the session the executor serves on it. */
  end?: (options?: { code?: string }) => Promise<void>;
  /** Settles when the socket has closed. */
  closed: PromiseWithResolvers<void>;
  /** Set once the connection is closing on purpose. */
  closing: boolean;
}

/** The port to listen on: the option, else `PORT`, else 7443. */
function portOf(port: unknown): number {
  const value =
    port ??
    (process.env.PORT === undefined || process.env.PORT === ""
      ? TCP_DEFAULT_PORT
      : Number(process.env.PORT));
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 65_535
  ) {
    throw new ConfigError(
      `serveTcp(): port must be a whole number from 0 to 65535${port === undefined ? " (read from the PORT environment variable)" : ""}, not ${JSON.stringify(port ?? process.env.PORT)}`,
    );
  }
  return value;
}

/** A byte bound: a whole number of at least `min`, or a `ConfigError` naming it. */
function bytesOf(
  value: unknown,
  key: string,
  fallback: number,
  min: number,
): number {
  if (value === undefined) {
    return fallback;
  }
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < min
  ) {
    throw new ConfigError(
      `serveTcp(): ${key} must be a whole number of bytes, at least ${min}, not ${JSON.stringify(value)}`,
    );
  }
  return value;
}

/** Checks `tls`, or a `ConfigError` naming what is wrong. */
function tlsOf(tls: unknown): ServeHttpTlsOptions | undefined {
  if (tls === undefined) {
    return undefined;
  }
  const value = tls as Partial<ServeHttpTlsOptions> | null;
  const material = (entry: unknown): boolean =>
    (typeof entry === "string" && entry.length > 0) || entry instanceof Blob;
  if (
    value === null ||
    typeof value !== "object" ||
    !material(value.cert) ||
    !material(value.key)
  ) {
    throw new ConfigError(
      "serveTcp(): tls must be { cert, key, ca?, passphrase? }, with cert and key as PEM strings or files",
    );
  }
  const { ca, passphrase } = value;
  if (
    ca !== undefined &&
    !(typeof ca === "string" && ca.length > 0) &&
    !(
      Array.isArray(ca) &&
      ca.length > 0 &&
      ca.every((entry) => typeof entry === "string" && entry.length > 0)
    )
  ) {
    throw new ConfigError(
      "serveTcp(): tls.ca must be a PEM string or a list of them: the CA that signs the workers' client certificates",
    );
  }
  if (passphrase !== undefined && typeof passphrase !== "string") {
    throw new ConfigError("serveTcp(): tls.passphrase must be a string");
  }
  return value as ServeHttpTlsOptions;
}

/** Whether a peer address is this machine's: `127.0.0.0/8`, `::1`, or either mapped. */
function isLoopbackAddress(address: string | undefined): boolean {
  if (address === undefined) {
    return false;
  }
  return isLoopbackHost(address.replace(/^::ffff:/i, ""));
}

/**
 * Serves a remote executor over TCP with `Bun.listen`: each connection is
 * one session (`hello`, `welcome`, then invokes, progress, logs, outcomes
 * and heartbeats in both directions), as `acceptSession` serves it.
 *
 * What it takes care of: the preface and length framing over a stream that
 * keeps no message boundaries; a bounded outbound queue written on `drain`,
 * since a socket's `write()` takes only what the kernel accepts; reading
 * paused while a session falls behind; ALPN `bun-jobs/1` on TLS; a
 * connection's confidentiality (TLS, a Unix socket, or a loopback peer),
 * which decides whether its frames are sealed; and a half-close that lets
 * the last frames arrive.
 *
 * ```ts
 * import { createRemoteExecutor } from "@bunnery/jobs/remote";
 * import { serveTcp } from "@bunnery/jobs/remote/serve";
 *
 * const executor = createRemoteExecutor({ secret: process.env.BUN_JOBS_SECRET!, handlers });
 * const server = serveTcp(executor, {
 *   tls: { cert: Bun.file("cert.pem"), key: Bun.file("key.pem") },
 *   healthPort: 8080,
 * });
 * console.log(`executor at ${server.url}`);
 * ```
 *
 * @throws {ConfigError} for an unusable option, before anything listens.
 */
export function serveTcp(
  executor: RemoteExecutor,
  options: ServeTcpOptions = {},
): RemoteTcpServer {
  if (
    typeof executor !== "function" ||
    typeof (executor as Partial<RemoteExecutor>).acceptSession !== "function"
  ) {
    throw new ConfigError(
      "serveTcp(): the first argument is the executor createRemoteExecutor() returns",
    );
  }
  if (options === null || typeof options !== "object") {
    throw new ConfigError("serveTcp(): options must be an object");
  }
  const unix = options.unix;
  if (unix !== undefined) {
    if (typeof unix !== "string" || unix.length === 0) {
      throw new ConfigError("serveTcp(): unix must be the socket's path");
    }
    if (options.port !== undefined || options.hostname !== undefined) {
      throw new ConfigError(
        "serveTcp(): unix listens on a socket file instead of a port: give unix, or port and hostname",
      );
    }
  }
  const port = unix === undefined ? portOf(options.port) : undefined;
  const hostname = options.hostname ?? "0.0.0.0";
  if (typeof hostname !== "string" || hostname.length === 0) {
    throw new ConfigError("serveTcp(): hostname must be a non-empty string");
  }
  const tls = tlsOf(options.tls);
  const maxBufferedBytes = bytesOf(
    options.maxBufferedBytes,
    "maxBufferedBytes",
    TCP_MAX_BUFFERED_BYTES,
    64 * 1024,
  );
  const maxFrameBytes = bytesOf(
    options.maxFrameBytes,
    "maxFrameBytes",
    TCP_MAX_FRAME_BYTES,
    64 * 1024,
  );
  if (maxFrameBytes > 0xff_ff_ff_ff) {
    throw new ConfigError(
      "serveTcp(): maxFrameBytes must be at most 4294967295: a frame's length is 4 bytes",
    );
  }
  const healthPort =
    options.healthPort === undefined ? undefined : portOf(options.healthPort);

  const connections = new Set<Socket<Connection>>();

  /** Starts the session once the connection can carry frames. */
  const begin = (socket: Socket<Connection>): void => {
    const connection = socket.data;
    if (unix === undefined) {
      socket.setNoDelay(true);
      socket.setKeepAlive(true, KEEPALIVE_MS);
    }
    const writer = new FrameWriter(socket, maxBufferedBytes);
    const inbox = new FrameInbox(socket, maxBufferedBytes);
    connection.writer = writer;
    connection.inbox = inbox;
    writer.preface();
    const confidential =
      tls !== undefined ||
      unix !== undefined ||
      isLoopbackAddress(socket.remoteAddress);
    const label =
      unix === undefined
        ? `${tls === undefined ? "tcp" : "tcp+tls"}://${socket.remoteAddress}:${socket.remotePort}`
        : `unix://${unix.replaceAll("\0", "@")}`;
    const closeSocket = async (): Promise<void> => {
      if (connection.closing) {
        await connection.closed.promise;
        return;
      }
      connection.closing = true;
      const grace = setTimeout(() => socket.terminate(), CLOSE_GRACE_MS);
      await Promise.race([writer.flushed(), Bun.sleep(CLOSE_GRACE_MS)]);
      // shutdown() with no argument sends FIN and keeps reading; the
      // gateway closes on it. Not shutdown(true), which sends no FIN.
      try {
        socket.shutdown();
      } catch {
        socket.terminate();
      }
      await connection.closed.promise;
      clearTimeout(grace);
    };
    const session = executor.acceptSession({
      capabilities: { encoding: "binary", maxFrameBytes, confidential },
      label,
      send: async (frame) => {
        writer.send(frame);
      },
      frames: inbox,
      close: closeSocket,
    });
    connection.end = (endOptions) =>
      session.close({ code: endOptions?.code ?? "DRAINING" });
  };

  const listen = Bun.listen as unknown as (
    options: object,
  ) => TCPSocketListener<Connection>;
  const listener = listen({
    ...(unix === undefined ? { hostname, port } : { unix }),
    ...(tls === undefined
      ? {}
      : {
          tls: {
            ...tls,
            ALPNProtocols: TCP_ALPN,
            ...(tls.ca === undefined
              ? {}
              : { requestCert: true, rejectUnauthorized: true }),
          },
        }),
    socket: {
      open(socket: Socket<Connection>) {
        socket.data = {
          reader: new FrameReader(maxFrameBytes),
          closed: Promise.withResolvers<void>(),
          closing: false,
        };
        connections.add(socket);
        if (tls === undefined) {
          begin(socket);
        }
      },
      handshake(socket: Socket<Connection>, ok: boolean) {
        // A write before the handshake would be dropped, so the preface and
        // the session start here on TLS.
        if (!ok) {
          socket.terminate();
          return;
        }
        begin(socket);
      },
      data(socket: Socket<Connection>, chunk: Uint8Array) {
        const connection = socket.data;
        const frames = connection.reader.push(chunk);
        connection.inbox?.push(frames);
        if (connection.reader.failed !== undefined) {
          // Not the protocol, or a length past the bound: nothing more is read.
          socket.terminate();
        }
      },
      drain(socket: Socket<Connection>) {
        socket.data.writer?.drain();
      },
      end(socket: Socket<Connection>) {
        // The gateway closed its side: its session is over.
        socket.data.inbox?.end();
        socket.end();
      },
      close(socket: Socket<Connection>) {
        const connection = socket.data;
        connections.delete(socket);
        connection.writer?.close();
        connection.inbox?.end();
        connection.closed.resolve();
      },
      error(socket: Socket<Connection>) {
        socket.terminate();
      },
    },
  });

  let health: Server<undefined> | undefined;
  if (healthPort !== undefined) {
    health = Bun.serve({
      port: healthPort,
      hostname: unix === undefined ? hostname : "127.0.0.1",
      fetch(request) {
        const { pathname } = new URL(request.url);
        if (pathname !== "/healthz" && pathname !== "/readyz") {
          return new Response(null, { status: 404 });
        }
        return executor(new Request(request.url, { method: "GET" }));
      },
    });
  }

  const shown =
    hostname === "0.0.0.0" || hostname === "::" ? "localhost" : hostname;
  const host = shown.includes(":") ? `[${shown}]` : shown;
  const url = new URL(
    unix === undefined
      ? `${tls === undefined ? "tcp" : "tcp+tls"}://${host}:${listener.port}`
      : `unix://${encodeURI(unix).replaceAll("%00", "%2500")}`,
  );
  const healthOf =
    health === undefined
      ? undefined
      : {
          url: new URL(
            `http://${unix === undefined ? host : "127.0.0.1"}:${health.port}/`,
          ),
          port: health.port ?? 0,
        };
  let stopping: Promise<void> | undefined;
  return {
    url,
    port: unix === undefined ? listener.port : undefined,
    health: healthOf,
    stop: (force = false) => {
      stopping ??= (async () => {
        listener.stop(force);
        const live = [...connections];
        if (force) {
          for (const socket of live) {
            socket.terminate();
          }
        } else {
          await Promise.all(
            live.map(async (socket) => {
              const connection = socket.data;
              if (connection.end === undefined) {
                socket.terminate();
                return;
              }
              await connection.end().catch(() => {});
              await Promise.race([
                connection.closed.promise,
                Bun.sleep(CLOSE_GRACE_MS * 2),
              ]);
              socket.terminate();
            }),
          );
        }
        await health?.stop(force);
      })();
      return stopping;
    },
  };
}
