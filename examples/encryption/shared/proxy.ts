/**
 * A small recording proxy: what stands between a page and its server.
 *
 * A CDN, a load balancer or a gateway reads each request and each reply to
 * pass it on, and may keep a copy. This one does the same, and an example then
 * asks it whether a marker went past: `proxy.saw("marker")`. It passes on
 * ordinary requests, streamed replies and WebSocket messages.
 *
 * `saw()` also finds the marker as base64, as hex and escaped for a URL, so
 * that text which is only encoded does not pass for encrypted. Every example
 * sends the same thing without encryption too, where `saw()` must be true:
 * that shows that the proxy can see.
 */
import type { ServerWebSocket } from "bun";
import { Buffer } from "node:buffer";

/** One message that went past: a request, a reply, or a WebSocket message. */
interface Passed {
  /** Which way it went. */
  to: "server" | "client";
  /** Its readable head: the method and the address, or the status, with every header. */
  head: string;
  /** Its bytes so far; a streamed reply adds to them as it goes past. */
  chunks: Uint8Array[];
}

/** One WebSocket connection through the proxy. */
interface Connection {
  /** The address of the server's socket. */
  target: string;
  /** The proxy's socket to the server, once it is being opened. */
  upstream?: WebSocket;
  /** What the client sent before that socket was open. */
  waiting: (string | Uint8Array<ArrayBuffer>)[];
}

/** Options for {@link startProxy}. */
export interface ProxyOptions {
  /** The path and query the server gets, from those the client called. Default: the same. */
  rewrite?: (target: string) => string;
}

/** A running proxy. */
export interface Proxy {
  /** Where the client calls it: `http://127.0.0.1:<port>`. */
  url: string;
  /** Whether `text` went past, in either direction, as it is or only encoded. */
  saw: (text: string) => boolean;
  /** How many bytes went past in bodies and WebSocket messages. */
  bytes: () => number;
  /** A short readable piece of the last message to `to`, to print. */
  sample: (to: Passed["to"]) => string;
  /** Forgets everything that went past. */
  clear: () => void;
  /** Sends the last request to the server again, as anyone who copied it could. */
  resend: () => Promise<Response>;
  /** Drops every WebSocket, as a lost network does. */
  cut: () => void;
  /** Stops the proxy. */
  close: () => Promise<void>;
}

/** The ways `text` may be written without being encrypted. */
function spellings(text: string): string[] {
  const bytes = Buffer.from(text);
  // Base64 works on three bytes at a time, so the same text has three forms,
  // by where it starts. Their first and last letters depend on its neighbours.
  const base64 = [0, 1, 2].map((offset) =>
    Buffer.concat([Buffer.alloc(offset), bytes])
      .toString("base64")
      .replace(/=+$/, "")
      .slice(offset + 1, -2),
  );
  return [
    text,
    encodeURIComponent(text),
    bytes.toString("hex"),
    ...base64,
    ...base64.map((form) => form.replaceAll("+", "-").replaceAll("/", "_")),
  ];
}

/** The headers as text, one to a line. */
const lines = (headers: Headers): string =>
  [...headers].map(([name, value]) => `${name}: ${value}`).join("\n");

/** Starts a proxy in front of `server`, an address such as `http://127.0.0.1:3000`. */
export function startProxy(server: string, options: ProxyOptions = {}): Proxy {
  const { rewrite = (target) => target } = options;
  const passed: Passed[] = [];
  const sockets = new Set<ServerWebSocket<Connection>>();
  let last: (() => Request) | undefined;

  /** Keeps a message, and answers it so that a stream can add to it. */
  const keep = (
    to: Passed["to"],
    head: string,
    ...chunks: Uint8Array[]
  ): Passed => {
    const message = { to, head, chunks };
    passed.push(message);
    return message;
  };

  const proxy = Bun.serve<Connection>({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 60,

    async fetch(request, self) {
      const { pathname, search } = new URL(request.url);
      const called = pathname + search;
      const target = new URL(rewrite(called), server).href;
      const head = `${request.method} ${called}\n${lines(request.headers)}`;

      if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
        keep("server", head);
        const data: Connection = {
          target: target.replace(/^http/, "ws"),
          waiting: [],
        };
        return self.upgrade(request, { data })
          ? undefined
          : new Response(null, { status: 400 });
      }

      const body = await request.bytes();
      keep("server", head, body);
      const headers = new Headers(request.headers);
      headers.delete("host");
      last = () =>
        new Request(target, {
          method: request.method,
          headers,
          ...(body.length > 0 ? { body } : {}),
        });

      const reply = await fetch(last(), {
        redirect: "manual",
        decompress: false, // passed on as it is
      });
      const message = keep(
        "client",
        `${reply.status}\n${lines(reply.headers)}`,
      );
      const through = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          message.chunks.push(chunk);
          controller.enqueue(chunk);
        },
      });
      return new Response(reply.body?.pipeThrough(through) ?? null, reply);
    },

    websocket: {
      perMessageDeflate: false,
      open(ws) {
        sockets.add(ws);
        const upstream = new WebSocket(ws.data.target);
        upstream.binaryType = "arraybuffer";
        ws.data.upstream = upstream;
        upstream.onopen = () => {
          for (const data of ws.data.waiting.splice(0)) upstream.send(data);
        };
        upstream.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
          const bytes =
            typeof data === "string" ? Buffer.from(data) : new Uint8Array(data);
          keep("client", "", bytes);
          if (ws.readyState === 1)
            ws.send(typeof data === "string" ? data : bytes);
        };
        upstream.onclose = ({ code, reason }) => {
          // 1006 means "cut off": it cannot be sent, only done.
          if (code === 1006) ws.terminate();
          else ws.close(code, reason);
        };
      },
      message(ws, data) {
        const kept = new Uint8Array(Buffer.from(data as string));
        keep("server", "", kept);
        const { upstream, waiting } = ws.data;
        const sent = typeof data === "string" ? data : kept;
        if (upstream?.readyState === 1) upstream.send(sent);
        else waiting.push(sent);
      },
      close(ws, code, reason) {
        sockets.delete(ws);
        // A browser may send 1000 and 3000 to 4999 only.
        if (code === 1000 || code >= 3000)
          ws.data.upstream?.close(code, reason);
        else ws.data.upstream?.close();
      },
    },
  });

  return {
    url: `http://127.0.0.1:${proxy.port}`,
    saw: (text) => {
      const forms = spellings(text);
      return passed.some(({ head, chunks }) => {
        const all = `${head}\n${Buffer.concat(chunks).toString("latin1")}`;
        return forms.some((form) => all.includes(form));
      });
    },
    bytes: () =>
      passed.reduce(
        (total, { chunks }) =>
          total + chunks.reduce((size, chunk) => size + chunk.length, 0),
        0,
      ),
    sample: (to) => {
      const message = passed.findLast((one) => one.to === to);
      const bytes = Buffer.concat(message?.chunks ?? []).subarray(0, 48);
      return bytes.toString("latin1").replace(/[^\x20-\x7E]/g, ".");
    },
    clear: () => void passed.splice(0),
    resend: () => {
      if (last === undefined) throw new Error("no request went past yet");
      return fetch(last());
    },
    cut: () => {
      for (const ws of sockets) {
        ws.data.upstream?.terminate();
        ws.terminate();
      }
    },
    close: () => proxy.stop(true),
  };
}
