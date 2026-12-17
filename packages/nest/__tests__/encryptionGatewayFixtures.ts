/**
 * What the encrypted gateway tests share: an application with gateways that
 * listens, the proxy of `@bunnery/encryption`'s channel tests in front of it,
 * and a client that sees each packet as it is once it is opened.
 */
import type {
  DynamicModule,
  INestApplication,
  WebSocketAdapter,
} from "@nestjs/common";
import type { ServerWebSocket } from "bun";
import { createEncryptor } from "@bunnery/encryption";
import { NestFactory } from "@nestjs/core";
import { proxyTo, until } from "../../encryption/__tests__/channelHelpers";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { BunWebSocketAdapter } from "../lib/BunWebSocketAdapter";
import { KEYS, moduleWith } from "./encryptionFixtures";

export { proxyTo, until };

const ends: (() => unknown)[] = [];

/** Runs `end` when the test is over. */
export const later = (end: () => unknown): void => void ends.push(end);

/** Ends everything the test started, the last first. */
export async function endAll(): Promise<void> {
  for (const end of ends.splice(0).reverse()) await end();
}

/** What {@link serve} takes beside the gateways. */
interface ServeOptions {
  /** `EncryptionModule`, or another module. Default: one with {@link KEYS}. */
  readonly encryption?: DynamicModule;
  /** The WebSocket adapter. Default: @bunnery/nest's. */
  readonly sockets?: (app: INestApplication) => WebSocketAdapter;
  /** The HTTP adapter. Default: a new one. */
  readonly adapter?: BunHttpAdapter;
  /** Nest's logger. Default: none. */
  readonly logger?: Parameters<typeof NestFactory.create>[2];
}

/** A served application. */
interface Served {
  /** The application. */
  readonly app: INestApplication;
  /** Its HTTP adapter. */
  readonly adapter: BunHttpAdapter;
  /** Its WebSocket adapter. */
  readonly sockets: BunWebSocketAdapter;
  /** Its port. */
  readonly port: number;
}

/** Serves `gateways`, on a port of its own. */
export async function serve(
  gateways: (new (...args: never[]) => object)[],
  {
    encryption,
    sockets = (app) =>
      new BunWebSocketAdapter({ httpAdapter: app.getHttpAdapter() as never }),
    adapter = new BunHttpAdapter(0),
    logger = { logger: false },
  }: ServeOptions = {},
): Promise<Served> {
  const app = await NestFactory.create(
    moduleWith({ providers: gateways }, encryption),
    adapter,
    { abortOnError: false, ...logger },
  );
  const used = sockets(app);
  app.useWebSocketAdapter(used);
  later(() => app.close());
  await app.listen(0);
  return {
    app,
    adapter,
    sockets: used as BunWebSocketAdapter,
    port: Number(adapter.listeningPort),
  };
}

/** One client, and what it heard. */
interface Client {
  /** The packets it was sent, opened and parsed; what is not JSON, as it is. */
  readonly got: unknown[];
  /** How it ended; pending until then. */
  readonly closed: Promise<[code: number, reason: string]>;
  /** Sends one event, with an ack id when one is given. */
  readonly say: (event: string, data?: unknown, id?: number) => void;
  /** Sends `data` as it is. */
  readonly send: (data: string | Uint8Array) => void;
  /** Closes it. */
  readonly close: (code?: number, reason?: string) => void;
  /** Waits for the next packet that `check` accepts, and answers it. */
  readonly next: (check?: (packet: unknown) => boolean) => Promise<unknown>;
}

/** The parts of a socket that {@link connect} uses, plain or encrypted. */
interface Socket {
  onopen: ((event: never) => unknown) | null;
  onmessage: ((event: never) => unknown) | null;
  onclose: ((event: never) => unknown) | null;
  send: (data: string | Uint8Array<ArrayBuffer>) => void;
  close: (code?: number, reason?: string) => void;
}

/** Connects to `path` on `port`, encrypted unless `publicKey` is `null`, and waits until it is open or closed. */
export async function connect(
  port: number,
  path: string,
  {
    publicKey = KEYS.publicKey,
    protocols = [],
  }: { publicKey?: string | null; protocols?: string[] } = {},
): Promise<Client> {
  const url = `ws://127.0.0.1:${port}${path}`;
  let socket: Socket;
  if (publicKey === null) {
    const plain = new WebSocket(url, protocols);
    plain.binaryType = "arraybuffer";
    socket = plain as unknown as Socket;
  } else {
    const open = await createEncryptor({ publicKeys: publicKey })["~channel"]();
    socket = open(url, protocols) as unknown as Socket;
  }
  const got: unknown[] = [];
  let read = 0;
  socket.onmessage = ({ data }: { data: string | ArrayBuffer }) => {
    if (typeof data !== "string") return void got.push(new Uint8Array(data));
    try {
      got.push(JSON.parse(data));
    } catch {
      got.push(data);
    }
  };
  const closed = new Promise<[number, string]>((resolve) => {
    socket.onclose = ({ code, reason }: { code: number; reason: string }) =>
      resolve([code, reason]);
  });
  await Promise.race([
    closed,
    new Promise((resolve) => (socket.onopen = resolve)),
  ]);
  later(() => socket.close());
  return {
    got,
    closed,
    send: (data) => socket.send(data as string),
    say: (event, data, id) =>
      socket.send(
        JSON.stringify({ type: 2, namespace: "/", id, data: [event, data] }),
      ),
    close: (code, reason) => socket.close(code, reason),
    async next(check = () => true) {
      for (;;) {
        await until(() => got.length > read);
        const packet = got[read++];
        if (check(packet)) return packet;
      }
    },
  };
}

/** Puts a proxy in front of `port`. */
export function relay(port: number): ReturnType<typeof proxyTo> {
  const proxy = proxyTo(port);
  later(() => proxy.stop());
  return proxy;
}

/** Bun's own method of a socket, under what the adapter put on it. */
export const native = (socket: unknown): ServerWebSocket<unknown> =>
  Object.getPrototypeOf(socket) as ServerWebSocket<unknown>;
