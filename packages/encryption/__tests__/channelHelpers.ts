/**
 * What the encrypted channel tests share: a served channel, and a proxy
 * between it and its client that records every WebSocket message as it is on
 * the wire and can change it on the way.
 */
import type { ChannelContract, ChannelSpec } from "@bunnery/contract";
import type { ServerWebSocket } from "bun";
import { Buffer } from "node:buffer";
import {
  BunHttpAdapter,
  channelContract,
  defineChannel,
} from "@bunnery/common";
import { createClient } from "@bunnery/client";
import { z } from "zod";
import type { createEncryptor } from "../lib";
import { createDecryptor } from "../lib/server";
import { pair } from "./helpers";

/** Waits until `check` is true. */
export async function until(check: () => boolean, ms = 5_000): Promise<void> {
  const end = performance.now() + ms;
  while (!check()) {
    if (performance.now() > end) throw new Error("waited too long");
    await Bun.sleep(2);
  }
}

/** The channel's spec, encrypted unless a test says otherwise. */
const spec = {
  path: "/rooms/:room",
  receives: {
    say: z.object({ text: z.string().max(1_000_000) }),
    tell: z.object({ text: z.string() }),
    join: z.object({ topic: z.string() }),
    leave: null,
  },
  sends: {
    said: z.object({ text: z.string() }),
    news: z.object({ text: z.string() }),
  },
  replies: { say: "said" },
} as const satisfies ChannelSpec;

/** The encrypted channel, as a module shared with a browser would have it. */
export const secret = channelContract({ ...spec, encrypted: true });
/** The same channel, not encrypted: the controls. */
export const open = channelContract(spec);

/** One WebSocket message on the wire. */
export interface Wire {
  /** Which way it went. */
  readonly to: "server" | "client";
  /** Text, or bytes. */
  readonly data: string | Uint8Array;
}

/** What the proxy does with a message: what it sends in its place, in order. */
type Change = (
  message: Wire,
  /** The message's number in its direction and connection, from 0. */
  index: number,
  /** Sends something the other way, or later. */
  inject: (message: Wire) => void,
) => readonly (string | Uint8Array)[];

/** One connection through the proxy. */
interface Data {
  target: string;
  protocols: string[];
  up?: WebSocket;
  counts: { server: number; client: number };
  waiting: (() => void)[];
}

/** A proxy in front of `port`. */
export function proxyTo(port: number) {
  const wire: Wire[] = [];
  const closes: { by: "server" | "client"; code: number; reason: string }[] =
    [];
  const sockets = new Set<ServerWebSocket<Data>>();
  const state = {
    /** What to do with each message. Default: pass it on. */
    change: ((message) => [message.data]) as Change,
    /** The path and query to call in place of the client's. */
    rewrite: (target: string): string => target,
    /** Messages on the wire so far, by whom they go to. */
    wire,
    /** The closes, by who closed first. */
    closes,
    /** The connections made so far. */
    connections: 0,
    port: 0,
    stop: (): unknown => undefined,
    /** Ends the connection to both sides, as a lost network does. */
    cut: () => {
      for (const socket of sockets) {
        socket.terminate();
        socket.data.up?.terminate();
      }
    },
  };
  /** Writes to one side. */
  const write = (ws: ServerWebSocket<Data>, { to, data }: Wire): void => {
    const payload = typeof data === "string" ? data : Buffer.from(data);
    if (to === "client") ws.send(payload);
    else if (ws.data.up!.readyState === 1) ws.data.up!.send(payload);
    else ws.data.waiting.push(() => ws.data.up!.send(payload));
  };
  const pass = (ws: ServerWebSocket<Data>, message: Wire): void => {
    wire.push(message);
    const index = ws.data.counts[message.to]++;
    for (const data of state.change(message, index, (other) =>
      write(ws, other),
    ))
      write(ws, { to: message.to, data });
  };
  const server = Bun.serve<Data>({
    port: 0,
    fetch(request, self) {
      const { pathname, search } = new URL(request.url);
      const protocols = request.headers.get("sec-websocket-protocol");
      const data: Data = {
        target: state.rewrite(pathname + search),
        protocols: protocols === null ? [] : protocols.split(/,\s*/),
        counts: { server: 0, client: 0 },
        waiting: [],
      };
      return self.upgrade(request, { data })
        ? undefined
        : new Response(null, { status: 400 });
    },
    websocket: {
      maxPayloadLength: 64 * 1024 * 1024,
      open(ws) {
        state.connections++;
        sockets.add(ws);
        const up = new WebSocket(
          `ws://127.0.0.1:${port}${ws.data.target}`,
          ws.data.protocols,
        );
        up.binaryType = "arraybuffer";
        ws.data.up = up;
        up.onopen = () => {
          for (const send of ws.data.waiting.splice(0)) send();
        };
        up.onmessage = ({ data }) =>
          pass(ws, {
            to: "client",
            data:
              typeof data === "string"
                ? data
                : new Uint8Array(data as ArrayBuffer),
          });
        up.onclose = ({ code, reason }) => {
          if (!sockets.has(ws)) return;
          closes.push({ by: "server", code, reason });
          ws.close(code === 1006 ? 1011 : code, reason);
        };
      },
      message(ws, message) {
        pass(ws, {
          to: "server",
          data: typeof message === "string" ? message : new Uint8Array(message),
        });
      },
      close(ws, code, reason) {
        if (!sockets.delete(ws)) return;
        if (ws.data.up!.readyState < 2) {
          closes.push({ by: "client", code, reason });
          ws.data.up!.close(
            code === 1000 || (code >= 3000 && code < 5000) ? code : 1000,
            reason,
          );
        }
      },
    },
  });
  state.port = server.port!;
  state.stop = () => server.stop(true);

  return state;
}

/** What a served channel saw. */
export interface Served {
  adapter: BunHttpAdapter;
  port: number;
  /** Every `say` and `tell`, in order. */
  heard: string[];
  /** Sends news to a room's topic from the server. */
  publish: (topic: string, text: string) => Promise<number>;
  /** The sockets that are open. */
  sockets: Set<ServerWebSocket<unknown>>;
  /** Stops it. */
  stop: () => Promise<unknown>;
}

export const keys = pair();

/** Serves `contract`: `say` is answered in capitals, `join` subscribes. */
export async function serve(
  contract: ChannelContract<typeof spec & { encrypted?: boolean }>,
  options: {
    decryptor?: ReturnType<typeof createDecryptor>;
    path?: (data: { path: string }) => string;
    onOpen?: (ws: ServerWebSocket<unknown>) => void;
    websocket?: object;
  } = {},
): Promise<Served> {
  const channel = defineChannel(contract);
  const adapter = new BunHttpAdapter(0, {
    ...(options.websocket === undefined
      ? {}
      : { websocket: { wsOptions: options.websocket } }),
  });
  const served: Served = {
    adapter,
    port: 0,
    heard: [],
    publish: (topic, text) =>
      channel.publish(adapter.server as never, topic, "news", { text }),
    sockets: new Set(),
    stop: () => adapter.close(),
  };
  adapter.webSocketAdapter.on("open", (ws) => {
    served.sockets.add(ws);
    options.onOpen?.(ws);
  });
  adapter.webSocketAdapter.on("close", (ws) => void served.sockets.delete(ws));
  adapter.ws(
    channel.path,
    channel.handler(
      {
        say(_ws, { text }) {
          served.heard.push(text);
          return { text: text.toUpperCase() };
        },
        tell(ws, { text }) {
          served.heard.push(text);
          void channel.send(ws, "news", { text: `heard ${text}` });
        },
        join(ws, { topic }) {
          ws.subscribe(topic);
          void channel.send(ws, "news", { text: `joined ${topic}` });
        },
        leave(ws) {
          void channel.publish(ws, "all", "news", { text: "someone left" });
          ws.close(1000, "bye");
        },
      },
      contract.meta.encrypted === true
        ? {
            decryptor:
              options.decryptor ?? createDecryptor({ keys: keys.privateKey }),
            ...(options.path === undefined ? {} : { path: options.path }),
          }
        : undefined,
    ),
    channel.options(),
  );
  served.port = Number((await adapter.listen(0)).port);
  return served;
}

/** The options of a client's `channel()` a test may change. */
export interface ChannelOpenOptions {
  encryptor?: ReturnType<typeof createEncryptor>;
  validate?: false;
  reconnect?: false;
}

/** A client of `port` that keeps what it logs. */
export function api(port: number) {
  const logged: string[] = [];
  const log = (...parts: unknown[]): void =>
    void logged.push(
      parts
        .map((part) =>
          part instanceof Error ? Bun.inspect(part) : String(part),
        )
        .join(" "),
    );
  return {
    logged,
    client: createClient({
      baseUrl: `http://127.0.0.1:${port}`,
      logger: { warn: log, error: log },
    } as never),
  };
}
