/**
 * `serveWebSocket`: a remote executor served over WebSockets with
 * `Bun.serve`, one session per socket. Part of `./remote/serve`.
 */

import type { ExecutorSessionIO, RemoteExecutor } from "../executor/types";
import type { ServeHttpTlsOptions } from "./index";
import type { Server, ServerWebSocket } from "bun";
import { ConfigError } from "../../shared/errors";
import { upgradeVerifier } from "../executor/upgrade";
import {
  WS_CLOSE,
  WS_SUBPROTOCOL,
  wsCloseCode,
  wsCloseReason,
} from "../../providers/ws/protocol";
import { mountOf, portOf, ROOT_PROBES, tlsOf } from "./options";

/** Options for {@link serveWebSocket}. */
export interface ServeWebSocketOptions {
  /**
   * The port to listen on. Defaults to the `PORT` environment variable, else
   * `8080`. `0` lets the system choose one; read it back from `port`.
   * Ignored with `unix`.
   */
  port?: number;
  /** The address to listen on. Defaults to `"0.0.0.0"`, every interface. Ignored with `unix`. */
  hostname?: string;
  /**
   * Listen on this Unix socket path instead of a port, for a worker on the
   * same machine (`ws+unix:///path/to.sock`). The upgrade's path is then
   * always `/`, so `path` does not apply.
   */
  unix?: string;
  /** Serve `wss:` with this certificate. Unset, plain `ws:`: put TLS in front of it, or keep it on loopback. */
  tls?: ServeHttpTlsOptions;
  /**
   * Where the executor is mounted: the path the workers' `url` names, e.g.
   * `"/bun-jobs"`. Defaults to `"/"`. An upgrade to any other path is
   * answered `404`; `/healthz` and `/readyz` are answered at the root too.
   */
  path?: string;
  /**
   * The largest message a worker may send, in bytes, from 65536 to
   * 67108864. Default 1048576 (1 MiB). Told to the worker in the session's
   * welcome, so it refuses a larger frame itself: Bun closes a socket that
   * receives one.
   */
  maxMessageBytes?: number;
  /**
   * The bytes a socket may hold unsent before the executor waits for it to
   * drain, from 16384 to 268435456. Default 1048576 (1 MiB). A send Bun
   * drops anyway ends the socket with `4429`, and the session is resumed.
   */
  maxBufferedBytes?: number;
}

/** A running WebSocket executor server. */
export interface RemoteWebSocketServer {
  /**
   * Where it listens, the mount path included: what a worker's `url` names
   * (with the host it is reached by). `ws+unix:///path` on a Unix socket.
   */
  readonly url: URL;
  /** The port it listens on: the one the system chose when `port` was `0`. `undefined` on a Unix socket. */
  readonly port: number | undefined;
  /** The Bun server underneath. */
  readonly server: Server<SocketData>;
  /**
   * Stops listening. Unless `force`, the executor drains first: no new
   * attempt is taken, each session ends with `4503` once its attempts have
   * sent their outcomes (`drain()`'s grace). With `force`, every socket is
   * cut at once, and the workers resume elsewhere or ask `status`.
   */
  stop: (force?: boolean) => Promise<void>;
}

/** What each socket holds. */
export interface SocketData {
  /** The session's inbound frames. */
  readonly inbound: Inbound;
  /** Wakes the sends waiting for the socket to drain. */
  readonly drained: Set<() => void>;
}

/** The port {@link serveWebSocket} uses when none is given and `PORT` is unset. */
const DEFAULT_PORT = 8080;

/** The bounds of the two sizes. */
const MESSAGE_BYTES = { min: 65_536, max: 67_108_864, fallback: 1_048_576 };
const BUFFERED_BYTES = { min: 16_384, max: 268_435_456, fallback: 1_048_576 };

/** Bun's idle timer on a socket, a backstop only: the session's heartbeat decides liveness. */
const IDLE_TIMEOUT_SECONDS = 120;

/** An async queue of frames, read once in order. */
class Inbound {
  /** Frames not yet read. */
  readonly #items: Uint8Array[] = [];
  /** The reader waiting for the next frame, if one is. */
  #wake: (() => void) | undefined;
  /** Set once the socket has closed. */
  #ended = false;

  /** Queues one frame. */
  push(frame: Uint8Array): void {
    this.#items.push(frame);
    this.#wake?.();
  }

  /** Ends the queue: the reader sees the frames left, then the end. */
  end(): void {
    this.#ended = true;
    this.#wake?.();
  }

  /** Whether the socket has closed. */
  get ended(): boolean {
    return this.#ended;
  }

  /** The frames, in order, until the end. */
  async *frames(): AsyncGenerator<Uint8Array> {
    for (;;) {
      const next = this.#items.shift();
      if (next !== undefined) {
        yield next;
      } else if (this.#ended) {
        return;
      } else {
        await new Promise<void>((resolve) => {
          this.#wake = resolve;
        });
        this.#wake = undefined;
      }
    }
  }
}

/** A whole number within bounds, or a `ConfigError`. */
function sizeOf(
  value: number | undefined,
  key: string,
  bounds: { min: number; max: number; fallback: number },
): number {
  if (value === undefined) {
    return bounds.fallback;
  }
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < bounds.min ||
    value > bounds.max
  ) {
    throw new ConfigError(
      `serveWebSocket(): ${key} must be a whole number from ${bounds.min} to ${bounds.max}, not ${JSON.stringify(value)}`,
    );
  }
  return value;
}

/** A problem answer, as the executor's own refusals read. */
function problem(
  status: number,
  title: string,
  detail: string,
  code?: string,
  headers: Record<string, string> = {},
): Response {
  return Response.json(
    {
      type: "about:blank",
      title,
      status,
      detail,
      ...(code === undefined ? {} : { code }),
    },
    {
      status,
      headers: { "content-type": "application/problem+json", ...headers },
    },
  );
}

/** Whether a request asks to upgrade to a WebSocket. */
function isUpgrade(request: Request): boolean {
  return request.headers.get("upgrade")?.toLowerCase() === "websocket";
}

/** Whether the request offers the binding's subprotocol. */
function offersSubprotocol(request: Request): boolean {
  const offered = request.headers.get("sec-websocket-protocol");
  return (
    offered !== null &&
    offered.split(",").some((entry) => entry.trim() === WS_SUBPROTOCOL)
  );
}

/**
 * Serves a remote executor over WebSockets with `Bun.serve`: each worker's
 * session on a socket of its own, opened by an upgrade with the subprotocol
 * `bun-jobs.v1` and signed like the handshake's `GET`, so an unsigned or
 * replayed upgrade is refused `401` before any socket opens. `/healthz` and
 * `/readyz` are answered on the same server.
 *
 * What it takes care of: every `send()` result Bun returns (a send it
 * drops ends the socket with `4429`, never lost in silence); waiting for a
 * socket to drain above `maxBufferedBytes`; refusing a binary message
 * (`4400`); and the close code of each ending (`4401` signature, `4408`
 * liveness, `4409` taken over by a resume, `4413` too large, `4429` busy,
 * `4503` draining, `1000` complete).
 *
 * ```ts
 * import { createRemoteExecutor } from "@bunnery/jobs/remote";
 * import { serveWebSocket } from "@bunnery/jobs/remote/serve";
 *
 * const executor = createRemoteExecutor({ secret: process.env.BUN_JOBS_SECRET!, handlers });
 * const server = serveWebSocket(executor, { path: "/bun-jobs" });
 * console.log(`executor at ${server.url}`); // workers use wss://<host>/bun-jobs
 * ```
 *
 * @throws {ConfigError} for an unusable option, before anything listens.
 */
export function serveWebSocket(
  executor: RemoteExecutor,
  options: ServeWebSocketOptions = {},
): RemoteWebSocketServer {
  const verify = upgradeVerifier(executor);
  if (
    typeof executor !== "function" ||
    typeof executor.acceptSession !== "function" ||
    verify === undefined
  ) {
    throw new ConfigError(
      "serveWebSocket(): the first argument is the executor createRemoteExecutor() returns",
    );
  }
  if (options === null || typeof options !== "object") {
    throw new ConfigError("serveWebSocket(): options must be an object");
  }
  const fn = "serveWebSocket()";
  const unix = options.unix;
  if (unix !== undefined && (typeof unix !== "string" || unix.length === 0)) {
    throw new ConfigError(
      "serveWebSocket(): unix must be the path of the socket to listen on",
    );
  }
  const mount = mountOf(options.path, fn);
  const port = unix === undefined ? portOf(options.port, fn, DEFAULT_PORT) : 0;
  const hostname = options.hostname ?? "0.0.0.0";
  if (typeof hostname !== "string" || hostname.length === 0) {
    throw new ConfigError(
      "serveWebSocket(): hostname must be a non-empty string",
    );
  }
  const tls = tlsOf(options.tls, fn);
  const maxMessageBytes = sizeOf(
    options.maxMessageBytes,
    "maxMessageBytes",
    MESSAGE_BYTES,
  );
  const maxBufferedBytes = sizeOf(
    options.maxBufferedBytes,
    "maxBufferedBytes",
    BUFFERED_BYTES,
  );

  const mounted = (pathname: string): boolean =>
    mount === "" ||
    pathname === mount ||
    pathname.startsWith(`${mount}/`) ||
    // A Unix socket's upgrade always names `/`.
    (unix !== undefined && pathname === "/");

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  /** The sockets open now, so a graceful stop closes each with its code. */
  const sockets = new Set<ServerWebSocket<SocketData>>();

  /** The session channel over one socket. */
  const ioOf = (ws: ServerWebSocket<SocketData>): ExecutorSessionIO => {
    const { inbound, drained } = ws.data;
    let chain: Promise<void> = Promise.resolve();
    /** Set once a send was dropped: the socket carries nothing more. */
    let failed = false;
    return {
      capabilities: { encoding: "text", maxFrameBytes: maxMessageBytes },
      label: `ws ${ws.remoteAddress || "unix"}`,
      send: (frame) => {
        const sent = chain.then(async () => {
          while (!inbound.ended && ws.getBufferedAmount() > maxBufferedBytes) {
            await new Promise<void>((resolve) => drained.add(resolve));
          }
          if (inbound.ended || failed) {
            throw new Error("the WebSocket is closed");
          }
          let status: number;
          try {
            status = ws.send(decoder.decode(frame));
          } catch {
            status = 0;
          }
          if (status === 0) {
            // Dropped: the frame is not on its way and its place in the
            // session's sequence is spent, so nothing more may go on this
            // socket, or the worker would see a gap. The session resumes on
            // another.
            failed = true;
            ws.close(WS_CLOSE.busy, "BUSY");
            throw new Error("the WebSocket dropped a frame");
          }
        });
        chain = sent.catch(() => {});
        return sent;
      },
      frames: inbound.frames(),
      close: async (close) => {
        if (!inbound.ended) {
          ws.close(wsCloseCode(close?.reason), wsCloseReason(close?.reason));
        }
      },
    };
  };

  const server = Bun.serve<SocketData>({
    ...(unix === undefined ? { port, hostname } : { unix }),
    ...(tls === undefined
      ? {}
      : {
          tls: {
            ...tls,
            ...(tls.ca === undefined
              ? {}
              : { requestCert: true, rejectUnauthorized: true }),
          },
        }),
    async fetch(request, bunServer) {
      const { pathname } = new URL(request.url);
      if (!isUpgrade(request)) {
        // The platform's probes, at the root or under the mount; the
        // executor answers them, unauthenticated.
        const probe = pathname.slice(pathname.lastIndexOf("/"));
        if (
          ROOT_PROBES.has(pathname) ||
          (ROOT_PROBES.has(probe) && mounted(pathname))
        ) {
          return await executor(request);
        }
        return mounted(pathname)
          ? problem(
              426,
              "Upgrade Required",
              `The remote executor takes WebSocket sessions here, with the subprotocol ${WS_SUBPROTOCOL}`,
              undefined,
              { upgrade: "websocket" },
            )
          : problem(
              404,
              "Not Found",
              `The remote executor is mounted at ${mount === "" ? "/" : mount}`,
            );
      }
      if (!mounted(pathname)) {
        return problem(
          404,
          "Not Found",
          `The remote executor is mounted at ${mount === "" ? "/" : mount}`,
        );
      }
      if (!offersSubprotocol(request)) {
        return problem(
          400,
          "Bad Request",
          `The upgrade must offer the subprotocol ${WS_SUBPROTOCOL}`,
          "UNSUPPORTED_PROTOCOL",
        );
      }
      const verdict = await verify(request);
      if (!verdict.ok) {
        return problem(401, "Unauthorized", verdict.detail, verdict.code);
      }
      const upgraded = bunServer.upgrade(request, {
        headers: { "sec-websocket-protocol": WS_SUBPROTOCOL },
        data: { inbound: new Inbound(), drained: new Set<() => void>() },
      });
      return upgraded
        ? undefined
        : problem(400, "Bad Request", "The WebSocket upgrade failed");
    },
    websocket: {
      maxPayloadLength: maxMessageBytes,
      backpressureLimit: maxBufferedBytes,
      closeOnBackpressureLimit: false,
      idleTimeout: IDLE_TIMEOUT_SECONDS,
      sendPings: true,
      perMessageDeflate: false,
      open(ws) {
        sockets.add(ws);
        executor.acceptSession(ioOf(ws));
      },
      message(ws, message) {
        if (typeof message !== "string") {
          ws.close(WS_CLOSE.protocol, "binary message");
          return;
        }
        ws.data.inbound.push(encoder.encode(message));
      },
      drain(ws) {
        const waiting = [...ws.data.drained];
        ws.data.drained.clear();
        for (const wake of waiting) {
          wake();
        }
      },
      close(ws) {
        sockets.delete(ws);
        ws.data.inbound.end();
        for (const wake of ws.data.drained) {
          wake();
        }
        ws.data.drained.clear();
      },
    },
  });

  const shown =
    hostname === "0.0.0.0" || hostname === "::" ? "localhost" : hostname;
  const url =
    unix === undefined
      ? new URL(
          `${tls === undefined ? "ws" : "wss"}://${shown.includes(":") ? `[${shown}]` : shown}:${server.port}${mount === "" ? "/" : mount}`,
        )
      : new URL(`ws+unix://${unix}`);
  return {
    url,
    port: unix === undefined ? (server.port ?? port) : undefined,
    server,
    stop: async (force = false) => {
      if (!force) {
        await executor.drain();
        // What the drain did not end (a socket whose hello has not come)
        // is told the same.
        for (const ws of sockets) {
          ws.close(WS_CLOSE.draining, "DRAINING");
        }
      }
      await server.stop(true);
    },
  };
}
