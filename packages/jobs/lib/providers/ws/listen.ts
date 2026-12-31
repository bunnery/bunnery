import type {
  DuplexSession,
  ExecuteFacet,
  ExecuteOpenContext,
  TransportClose,
} from "../../provider/index";
import { WS_MAX_DURATION_MS, WS_MAX_FRAME_BYTES } from "./facet";
import {
  WS_CLOSE,
  WS_SUBPROTOCOL,
  wsCloseCode,
  wsCloseReason,
} from "./protocol";

/** Encodes text frames for the inbox. */
const ENCODER = new TextEncoder();

/**
 * The `ws-reverse` execute facet: the worker listens with `Bun.serve`, and
 * each executor that dials in opens one session on a WebSocket of its own.
 * What `wsListen` configures, and what a remote worker given a `wss:`,
 * `ws:` or `ws+unix:` `listen` uses.
 *
 * The upgrade is not signed: the executor's first frame, its `hello`, is,
 * and the worker checks it before anything else crosses. The facet only
 * carries frames: it checks the path and the subprotocol, refuses binary
 * messages (`4400`), waits for a socket to drain, and ends a socket a send
 * was dropped on (`4429`).
 */

/** The bytes a socket may hold unsent before a send waits: 1 MiB. */
export const WS_LISTEN_MAX_BUFFERED_BYTES = 1_048_576;

/** Bun's idle timer on a socket, a backstop only: the session's heartbeat decides liveness. */
const IDLE_TIMEOUT_SECONDS = 120;

/** A loopback host a plain `ws:` listener may bind. */
const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;

/** Where and how to listen, as the target's `listen` gives it. */
export interface WsListenAddress {
  /** The address: `wss:`, `ws:` on a loopback address, or `ws+unix:///path`. */
  readonly url: string;
  /** The certificate, for `wss:`. */
  readonly tls?: {
    /** PEM certificate chain. */
    readonly cert: string;
    /** PEM private key. */
    readonly key: string;
    /** PEM certificate(s) client certificates are checked against. */
    readonly ca?: string | readonly string[];
    /** Ask each executor for a client certificate. */
    readonly requestCert?: boolean;
  };
}

/** The reason a listen address is not one this facet takes, or `undefined` when it is. */
export function wsListenUrlProblem(
  url: URL,
  tls: WsListenAddress["tls"] | undefined,
): string | undefined {
  if (
    url.protocol !== "wss:" &&
    url.protocol !== "ws:" &&
    url.protocol !== "ws+unix:"
  ) {
    return `listen must be wss: (or ws: on a loopback address, or ws+unix: on a Unix socket), not ${url.protocol}`;
  }
  if (url.protocol === "ws:" && !LOOPBACK.test(url.hostname)) {
    return `listen must be wss: unless it is a loopback address: ws: would carry every job's data unencrypted from ${url.host}`;
  }
  if (url.protocol === "wss:" && tls === undefined) {
    return "listen on wss: needs tls { cert, key }, the certificate the executors verify";
  }
  if (url.protocol !== "wss:" && tls !== undefined) {
    return `listen takes tls only on wss:, not ${url.protocol}`;
  }
  if (
    url.protocol === "ws+unix:" &&
    (url.host !== "" || url.pathname === "/")
  ) {
    return `listen must name the socket's path as ws+unix:///path/to.sock, not ${url.href}`;
  }
  return undefined;
}

/** What each socket holds. */
export interface SocketData {
  /** The socket's frames, for its session. */
  readonly inbox: Inbox;
  /** Wakes the sends waiting for it to drain. */
  readonly drained: Set<() => void>;
  /** Settles its session's `closed`. */
  settle: (close: TransportClose) => void;
}

/** An async queue of frames, read once in order. */
export class Inbox {
  readonly #items: Uint8Array[] = [];
  #wake: (() => void) | undefined;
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

/** What a session needs of its socket, whatever server accepted it. */
export type ListenSocket = Pick<
  Bun.ServerWebSocket<undefined>,
  "send" | "close" | "getBufferedAmount"
>;

/** A fresh socket's data: an empty inbox, nobody waiting. */
export function socketData(): SocketData {
  return {
    inbox: new Inbox(),
    drained: new Set<() => void>(),
    settle: () => {},
  };
}

/**
 * The session channel over one socket that has just opened: what a
 * listener yields for it. Its `closed` settles when {@link socketClosed}
 * runs for the socket.
 */
export function openedSession(
  ws: ListenSocket,
  data: SocketData,
  label: string,
  maxBufferedBytes: number,
): DuplexSession {
  const closed = new Promise<TransportClose>((resolve) => {
    data.settle = resolve;
  });
  return sessionOf(ws, data, label, maxBufferedBytes, closed);
}

/** A message arrived on a session's socket: text is a frame, binary ends the socket (`4400`). */
export function socketMessage(
  ws: ListenSocket,
  data: SocketData,
  message: string | Uint8Array,
): void {
  if (typeof message !== "string") {
    ws.close(WS_CLOSE.protocol, "binary message");
    return;
  }
  data.inbox.push(ENCODER.encode(message));
}

/** A session's socket drained: wakes the sends waiting for it. */
export function socketDrained(data: SocketData): void {
  const waiting = [...data.drained];
  data.drained.clear();
  for (const resume of waiting) {
    resume();
  }
}

/** A session's socket closed: ends its frames and settles its `closed`. */
export function socketClosed(
  data: SocketData,
  code: number,
  reason: string,
): void {
  data.inbox.end();
  for (const resume of data.drained) {
    resume();
  }
  data.drained.clear();
  data.settle({
    clean: code === WS_CLOSE.complete,
    code,
    ...(reason === "" ? {} : { reason }),
  });
}

/** The session channel over one accepted socket. */
function sessionOf(
  ws: ListenSocket,
  data: SocketData,
  label: string,
  maxBufferedBytes: number,
  closed: Promise<TransportClose>,
): DuplexSession {
  const decoder = new TextDecoder();
  const { inbox, drained } = data;
  let chain: Promise<void> = Promise.resolve();
  /** Set once a send was dropped: the socket carries nothing more. */
  let failed = false;
  return {
    label,
    send: (frame) => {
      const sent = chain.then(async () => {
        while (!inbox.ended && ws.getBufferedAmount() > maxBufferedBytes) {
          await new Promise<void>((resolve) => drained.add(resolve));
        }
        if (inbox.ended || failed) {
          throw new Error(`the WebSocket from ${label} is closed`);
        }
        let status: number;
        try {
          status = ws.send(decoder.decode(frame));
        } catch {
          status = 0;
        }
        if (status === 0) {
          // Dropped: its place in the session's sequence is spent, so
          // nothing more may go on this socket. The executor resumes.
          failed = true;
          ws.close(WS_CLOSE.busy, "BUSY");
          throw new Error(`the WebSocket from ${label} dropped a frame`);
        }
      });
      chain = sent.catch(() => {});
      return sent;
    },
    frames: inbox.frames(),
    closed,
    close: async (options) => {
      if (!inbox.ended) {
        const reason =
          options?.reason ??
          (typeof options?.code === "string" ? options.code : undefined);
        ws.close(
          typeof options?.code === "number"
            ? options.code
            : wsCloseCode(
                typeof options?.code === "string" ? options.code : reason,
              ),
          wsCloseReason(
            typeof options?.code === "string" ? options.code : reason,
          ),
        );
      }
      await closed;
    },
    bufferedBytes: () => ws.getBufferedAmount(),
  };
}

/** What {@link wsListenFacet} takes. */
export interface WsListenFacetOptions {
  /** Where to listen. Unset: the target's `listen`, as the context gives it. */
  readonly listen?: WsListenAddress;
  /** The bytes a socket may hold unsent before a send waits. Default {@link WS_LISTEN_MAX_BUFFERED_BYTES}. */
  readonly maxBufferedBytes?: number;
}

/**
 * Builds the facet. Each `listen()` call starts one server, yields a
 * session per executor socket, and stops the server (closing what is still
 * open) once the context's signal aborts. A port already in use throws
 * from the iterator, and the worker listens again with backoff.
 */
export function wsListenFacet(
  options: WsListenFacetOptions = {},
): ExecuteFacet {
  const maxBufferedBytes =
    options.maxBufferedBytes ?? WS_LISTEN_MAX_BUFFERED_BYTES;
  return {
    capabilities: {
      binding: "ws-reverse",
      shape: "session",
      direction: "reverse",
      streaming: true,
      duplex: true,
      ordered: true,
      reliable: true,
      flowControl: true,
      maxFrameBytes: WS_MAX_FRAME_BYTES,
      maxMessageBytes: WS_MAX_FRAME_BYTES,
      encoding: "text",
      // `wss:`, or `ws:` on loopback, or a Unix socket: each is private.
      confidential: true,
      resumable: true,
      maxDurationMs: WS_MAX_DURATION_MS,
    },
    ...(options.listen === undefined
      ? {}
      : {
          // Its own address: a target with this provider names none.
          locate: async () => ({
            url: options.listen!.url,
            label: labelOf(new URL(options.listen!.url)),
          }),
        }),
    listen: (ctx: ExecuteOpenContext) =>
      listenOn(options.listen ?? addressOf(ctx), maxBufferedBytes, ctx.signal),
  };
}

/** A secret-free name for a listen address. */
function labelOf(url: URL): string {
  return url.protocol === "ws+unix:"
    ? `ws+unix:${url.pathname}`
    : `${url.protocol}//${url.host}${url.pathname}`;
}

/** The target's `listen`, as the context gives it. */
function addressOf(ctx: ExecuteOpenContext): WsListenAddress {
  // The target hands its listener's certificate over as `tls`, with
  // `requestCert` beside the client members.
  const tls = ctx.tls;
  const requestCert =
    tls !== undefined &&
    "requestCert" in tls &&
    typeof tls.requestCert === "boolean"
      ? tls.requestCert
      : undefined;
  return {
    url: ctx.endpoint.url,
    ...(tls?.cert === undefined || tls.key === undefined
      ? {}
      : {
          tls: {
            cert: tls.cert,
            key: tls.key,
            ...(tls.ca === undefined ? {} : { ca: tls.ca }),
            ...(requestCert === undefined ? {} : { requestCert }),
          },
        }),
  };
}

/** Listens on `address` until `signal` aborts, yielding each executor's session. */
async function* listenOn(
  address: WsListenAddress,
  maxBufferedBytes: number,
  signal: AbortSignal,
): AsyncGenerator<DuplexSession> {
  const url = new URL(address.url);
  const unix = url.protocol === "ws+unix:" ? url.pathname : undefined;
  const path = unix === undefined ? url.pathname : undefined;
  const arrived: DuplexSession[] = [];
  let wake: (() => void) | undefined;
  const sockets = new Set<Bun.ServerWebSocket<SocketData>>();
  const tls = address.tls;
  const server = Bun.serve<SocketData>({
    ...(unix === undefined
      ? {
          port: Number(url.port || (url.protocol === "wss:" ? 443 : 80)),
          hostname: url.hostname.replace(/^\[|\]$/g, ""),
        }
      : { unix }),
    ...(tls === undefined
      ? {}
      : {
          tls: {
            cert: tls.cert,
            key: tls.key,
            ...(tls.ca === undefined ? {} : { ca: [tls.ca].flat() }),
            ...(tls.requestCert === true
              ? { requestCert: true, rejectUnauthorized: true }
              : {}),
          },
        }),
    fetch(request, bunServer) {
      const { pathname } = new URL(request.url);
      if (path !== undefined && pathname !== path) {
        return new Response("Not Found", { status: 404 });
      }
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return new Response(
          `Executors dial in here over a WebSocket, with the subprotocol ${WS_SUBPROTOCOL}`,
          { status: 426, headers: { upgrade: "websocket" } },
        );
      }
      const offered = (request.headers.get("sec-websocket-protocol") ?? "")
        .split(",")
        .map((name) => name.trim());
      if (!offered.includes(WS_SUBPROTOCOL)) {
        return new Response(
          `The upgrade must offer the subprotocol ${WS_SUBPROTOCOL}`,
          { status: 400 },
        );
      }
      const upgraded = bunServer.upgrade(request, {
        headers: { "sec-websocket-protocol": WS_SUBPROTOCOL },
        data: socketData(),
      });
      return upgraded
        ? undefined
        : new Response("The WebSocket upgrade failed", { status: 400 });
    },
    websocket: {
      maxPayloadLength: WS_MAX_FRAME_BYTES,
      backpressureLimit: maxBufferedBytes,
      closeOnBackpressureLimit: false,
      idleTimeout: IDLE_TIMEOUT_SECONDS,
      sendPings: true,
      perMessageDeflate: false,
      open(ws) {
        sockets.add(ws);
        const label =
          unix === undefined
            ? `ws-reverse ${ws.remoteAddress || "unknown"}`
            : `ws-reverse unix:${unix}`;
        arrived.push(openedSession(ws, ws.data, label, maxBufferedBytes));
        wake?.();
      },
      message(ws, message) {
        socketMessage(ws, ws.data, message);
      },
      drain(ws) {
        socketDrained(ws.data);
      },
      close(ws, code, reason) {
        sockets.delete(ws);
        socketClosed(ws.data, code, reason);
      },
    },
  });
  const onAbort = (): void => wake?.();
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    while (!signal.aborted) {
      const next = arrived.shift();
      if (next !== undefined) {
        yield next;
        continue;
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
      wake = undefined;
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
    for (const ws of sockets) {
      ws.close(WS_CLOSE.draining, "DRAINING");
    }
    await server.stop(true);
  }
}
