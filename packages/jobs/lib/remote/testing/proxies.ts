import type { Socket, TCPSocketListener } from "bun";

/**
 * Fault-injecting fakes that sit between a remote worker and a remote
 * executor, on loopback: what a load balancer, a CDN or a broken network
 * does to the traffic, with no cloud. Each listens on a port the system
 * chooses, on 127.0.0.1.
 *
 * - `interceptingHttpProxy`: an HTTP proxy that forwards each request and
 *   lets a test change, hold, repeat or drop it, or its answer.
 * - `bufferingHttpProxy`: a proxy that buffers streamed answers, either
 *   whole until they end (`"hold"`) or in fixed blocks (`"blocks"`), as
 *   nginx without `X-Accel-Buffering: no`, or a CDN, does.
 * - `idleCuttingProxy`: a TCP proxy that cuts a connection after it has
 *   been silent in both directions for `idleMs`, as a load balancer's idle
 *   timeout does.
 */

/** A proxy in front of an HTTP server. */
export interface HttpProxy {
  /** The proxy's origin, `http://127.0.0.1:<port>`. */
  readonly origin: string;
  /** How many requests reached the proxy. */
  readonly requests: number;
  /** Stops listening and drops every connection. */
  stop: () => void;
}

/** Forwards a request to the upstream, unchanged, and answers its response. */
export type Forward = (request: Request) => Promise<Response>;

/**
 * Answers one request: call `forward` (any number of times, or not at all)
 * and answer what the client should see.
 */
export type Intercept = (
  request: Request,
  forward: Forward,
) => Promise<Response>;

/** Where a proxy forwards to: an origin, or a function asked per request (a load balancer's choice). */
export type Upstream = string | (() => string);

/** The upstream URL a request to the proxy stands for. */
function upstreamUrl(upstream: Upstream, request: Request): string {
  const url = new URL(request.url);
  const origin = typeof upstream === "function" ? upstream() : upstream;
  return `${origin}${url.pathname}${url.search}`;
}

/**
 * Starts an HTTP proxy on an OS-assigned loopback port in front of
 * `upstream` (an origin, `http://127.0.0.1:<port>`, or a function that picks one per request). Each request is read
 * whole and forwarded with its exact bytes and headers, so a signature over
 * the body still verifies; `intercept`, when given, decides what each
 * request does. Bun's idle timer is off, as an executor's own server has
 * it, since a job's answer may be long silent.
 */
export function interceptingHttpProxy(
  upstream: Upstream,
  intercept?: Intercept,
): HttpProxy {
  let requests = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      requests += 1;
      const method = request.method;
      const bodyless = method === "GET" || method === "HEAD";
      const body = bodyless ? undefined : await request.arrayBuffer();
      const forward: Forward = async (sent) => {
        const bytes =
          sent === request
            ? body
            : sent.method === "GET" || sent.method === "HEAD"
              ? undefined
              : await sent.clone().arrayBuffer();
        const headers = new Headers(sent.headers);
        headers.delete("host");
        return await fetch(upstreamUrl(upstream, sent), {
          method: sent.method,
          headers,
          body: bytes,
          signal: request.signal,
          // A stream is passed through as it arrives.
          decompress: false,
        });
      };
      // The intercept sees a request it may read: its body was read here.
      const replay = new Request(request.url, {
        method,
        headers: request.headers,
        body,
        signal: request.signal,
      });
      const answer =
        intercept ?? ((sent: Request, next: Forward) => next(sent));
      try {
        return await answer(replay, (sent) =>
          forward(sent === replay ? request : sent),
        );
      } catch (error) {
        return new Response(`proxy: ${String(error)}`, { status: 502 });
      }
    },
  });
  return {
    origin: `http://127.0.0.1:${server.port}`,
    get requests() {
      return requests;
    },
    stop: () => {
      void server.stop(true);
    },
  };
}

/** How a buffering proxy holds a streamed answer back. */
export type BufferingMode = "hold" | "blocks";

/** The options of {@link bufferingHttpProxy}. */
export interface BufferingHttpProxyOptions {
  /** `"hold"` answers the whole body once it ends; `"blocks"` passes it on in blocks of `blockBytes`. */
  mode: BufferingMode;
  /** The block size of `"blocks"`, in bytes. Default `65_536`, nginx's default buffers. */
  blockBytes?: number;
}

/** Re-chunks a body into blocks of `size` bytes, the last one short. */
function inBlocks(
  body: ReadableStream<Uint8Array>,
  size: number,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let held = new Uint8Array(0);
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      for (;;) {
        if (held.byteLength >= size) {
          controller.enqueue(held.slice(0, size));
          held = held.slice(size);
          return;
        }
        const { done, value } = await reader.read();
        if (done) {
          if (held.byteLength > 0) {
            controller.enqueue(held);
            held = new Uint8Array(0);
          }
          controller.close();
          return;
        }
        const next = new Uint8Array(held.byteLength + value.byteLength);
        next.set(held);
        next.set(value, held.byteLength);
        held = next;
      }
    },
    async cancel(reason) {
      await reader.cancel(reason);
    },
  });
}

/**
 * Starts a proxy in front of `upstream` that buffers every answer's body:
 * whole until it ends (`"hold"`), or in blocks of `blockBytes`
 * (`"blocks"`). Requests pass unchanged.
 */
export function bufferingHttpProxy(
  upstream: Upstream,
  options: BufferingHttpProxyOptions,
): HttpProxy {
  const blockBytes = options.blockBytes ?? 65_536;
  return interceptingHttpProxy(upstream, async (request, forward) => {
    const response = await forward(request);
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    if (options.mode === "hold" || response.body === null) {
      const bytes = await response.arrayBuffer();
      return new Response(bytes, { status: response.status, headers });
    }
    return new Response(inBlocks(response.body, blockBytes), {
      status: response.status,
      headers,
    });
  });
}

/** A TCP proxy that cuts idle connections. */
export interface IdleCuttingProxy {
  /** The port the proxy listens on, on 127.0.0.1. */
  readonly port: number;
  /** How many connections it has cut for being idle. */
  readonly cuts: number;
  /** Stops listening and drops every connection. */
  stop: () => void;
}

/** Options for {@link idleCuttingProxy}. */
export interface IdleCuttingProxyOptions {
  /** How long a connection may carry no byte, either way, before it is cut, in ms. */
  idleMs: number;
}

/**
 * Bytes one side of a connection has taken and the socket has not yet
 * written: a socket write may take part of a chunk, and the rest goes out on
 * `drain`, so nothing is dropped however slowly the far side reads.
 */
interface Outbox {
  /** Chunks waiting, oldest first. */
  queue: Uint8Array[];
  /** The other side has ended: end this one once the queue is written. */
  ending?: boolean;
}

/** Writes `chunk` to `socket` after anything already waiting, keeping what it does not take. */
function writeAll(
  socket: { write: (data: Uint8Array) => number },
  outbox: Outbox,
  chunk: Uint8Array,
): void {
  if (outbox.queue.length > 0) {
    outbox.queue.push(new Uint8Array(chunk));
    return;
  }
  const written = socket.write(chunk);
  if (written < chunk.byteLength) {
    outbox.queue.push(new Uint8Array(chunk.subarray(Math.max(0, written))));
  }
}

/**
 * Writes what `outbox` holds, on `drain`, until the socket takes no more;
 * ends the socket once it is all written if the other side has ended.
 */
function flush(
  socket: { write: (data: Uint8Array) => number; end: () => void },
  outbox: Outbox,
): void {
  while (outbox.queue.length > 0) {
    const chunk = outbox.queue[0];
    const written = socket.write(chunk);
    if (written < chunk.byteLength) {
      outbox.queue[0] = chunk.subarray(Math.max(0, written));
      return;
    }
    outbox.queue.shift();
  }
  if (outbox.ending === true) {
    socket.end();
  }
}

/** Ends `socket` once what `outbox` holds for it is written: the other side ended. */
function endAfter(
  socket: { write: (data: Uint8Array) => number; end: () => void },
  outbox: Outbox,
): void {
  outbox.ending = true;
  flush(socket, outbox);
}

/** Per client connection: its upstream, what waits for each side, and its idle timer. */
interface Downstream {
  /** The connection to the real server, once open. */
  up?: Socket<UpSocket>;
  /** Bytes for the upstream, before it opened or while it is full. */
  toUp: Outbox;
  /** Bytes for the client, while it is full. */
  toDown: Outbox;
  /** The idle timer, restarted by bytes either way. */
  timer?: ReturnType<typeof setTimeout>;
}

/** Per upstream connection: the client connection it serves. */
interface UpSocket {
  /** The client connection this one carries bytes for. */
  down: Socket<Downstream>;
}

/**
 * Starts a TCP proxy on an OS-assigned loopback port in front of
 * `host:port`, which cuts a connection once no byte has crossed it, either
 * way, for `idleMs`: both sides see it closed, as behind a load balancer
 * whose idle timeout ran out. Bytes pass in order and none is dropped,
 * however slowly either side reads.
 */
export function idleCuttingProxy(
  host: string,
  port: number,
  options: IdleCuttingProxyOptions,
): IdleCuttingProxy {
  const live = new Set<Socket<Downstream> | Socket<UpSocket>>();
  let cuts = 0;
  const arm = (down: Socket<Downstream>): void => {
    clearTimeout(down.data.timer);
    down.data.timer = setTimeout(() => {
      cuts += 1;
      down.data.up?.terminate();
      down.terminate();
    }, options.idleMs);
  };
  const listener: TCPSocketListener<Downstream> = Bun.listen<Downstream>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(down) {
        down.data = { toUp: { queue: [] }, toDown: { queue: [] } };
        live.add(down);
        arm(down);
        Bun.connect<UpSocket>({
          hostname: host,
          port,
          data: { down },
          socket: {
            open(up) {
              live.add(up);
              down.data.up = up;
              flush(up, down.data.toUp);
            },
            data(up, chunk) {
              arm(up.data.down);
              writeAll(up.data.down, up.data.down.data.toDown, chunk);
            },
            drain(up) {
              flush(up, up.data.down.data.toUp);
            },
            close(up) {
              live.delete(up);
              endAfter(up.data.down, up.data.down.data.toDown);
            },
            error(up) {
              up.data.down.end();
            },
          },
        }).catch(() => down.end());
      },
      data(down, chunk) {
        arm(down);
        if (down.data.up) {
          writeAll(down.data.up, down.data.toUp, chunk);
        } else {
          down.data.toUp.queue.push(new Uint8Array(chunk));
        }
      },
      drain(down) {
        flush(down, down.data.toDown);
      },
      close(down) {
        clearTimeout(down.data.timer);
        live.delete(down);
        if (down.data.up) {
          endAfter(down.data.up, down.data.toUp);
        }
      },
      error(down) {
        down.data.up?.end();
      },
    },
  });
  return {
    port: listener.port,
    get cuts() {
      return cuts;
    },
    stop: () => {
      listener.stop(true);
      for (const socket of live) {
        if ("toUp" in (socket.data as object)) {
          clearTimeout((socket.data as Downstream).timer);
        }
        socket.terminate();
      }
      live.clear();
    },
  };
}
