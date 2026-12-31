/**
 * Encrypted gateways, as the WebSocket adapter serves them: which gateways of
 * an application are encrypted, and a client whose every way out is encrypted
 * or refused. The handshake, the numbering and the close codes are
 * @bunnery/common's, the same as an encrypted channel's.
 *
 * `./encryption`'s module declares an application's gateways here, under the
 * router its HTTP adapter and its WebSocket adapter share. The adapter asks
 * for them as each client connects. Nothing here names `@bunnery/encryption`,
 * which an application without it does not have.
 */
import type {
  BunRouter,
  LogValue,
  BunWebSocketServerType,
  ChannelHandlerOptions,
  WebSocketClient,
} from "@bunnery/common";
import type { SecureSockets } from "@bunnery/common/lib/utils/secureSockets";
import { Buffer } from "node:buffer";
import { secureSockets } from "@bunnery/common/lib/utils/secureSockets";

/** One gateway of an application. */
export interface DeclaredGateway {
  /** Its class's name, for messages. */
  readonly name: string;
  /** The port it names; `0` for the application's own server. */
  readonly port: number;
  /** The URL path it serves: its `path`, then its `namespace`. */
  readonly route: string;
  /** What opens its clients' messages; absent for a gateway that is not encrypted. */
  readonly encryption?: () => ChannelHandlerOptions;
}

/** The gateways of one application. */
interface Declared {
  /** What stands for the application: its modules. */
  readonly application: object;
  /** All of them, the plain ones too. */
  readonly gateways: readonly DeclaredGateway[];
  /** The ports and paths a Bun adapter created, as {@link placeOf} writes them. */
  readonly created: Set<string>;
}

/** The gateways of each application, by the router it serves. */
const APPLICATIONS = new WeakMap<BunRouter, Declared>();

/** The clients whose connection is encrypted, from the moment it is. */
const ENCRYPTED = new WeakSet<object>();

/** One port and path, as a key. */
const placeOf = (port: number, route: string): string => `${port} ${route}`;

/** Declares the gateways of `application`, which is served on `router` from now on. */
export function declareGateways(
  router: BunRouter,
  application: object,
  gateways: readonly DeclaredGateway[],
): void {
  const known = APPLICATIONS.get(router);
  APPLICATIONS.set(router, {
    application,
    gateways,
    // Each of an application's `EncryptionModule`s declares the same gateways.
    // Another application on the same router has created none of its own yet.
    created: known?.application === application ? known.created : new Set(),
  });
}

/** Records that a Bun adapter on `router` serves `route` on `port`. */
export function gatewayCreated(
  router: BunRouter,
  port: number,
  route: string,
): void {
  APPLICATIONS.get(router)?.created.add(placeOf(port, route));
}

/**
 * The encrypted gateways of `router`'s application that no Bun adapter on that
 * router serves: something else does, in plain text.
 */
export function gatewaysNotServed(router: BunRouter): DeclaredGateway[] {
  const declared = APPLICATIONS.get(router);
  return (declared?.gateways ?? []).filter(
    ({ encryption, port, route }) =>
      encryption !== undefined && !declared?.created.has(placeOf(port, route)),
  );
}

/** What {@link encryptionFor} asks about a client. */
export interface ArrivedClient {
  /** Whether it is a client of `gateway`, by its path and its port. */
  readonly isOf: (gateway: DeclaredGateway) => boolean;
  /** The routes its path matches, as the router compares them, on any port. */
  readonly routes: () => readonly string[];
  /** Whether a handler that is no gateway serves it as well. */
  readonly hasOwnHandlers: () => boolean;
}

/**
 * What opens the messages of a client; `undefined` for one that has nothing to
 * do with encrypted gateways. Nobody can serve the others in a way that is
 * right for sure, so they are closed:
 *
 * - `"mixed"`, a client of both kinds of gateways;
 * - `"astray"`, one that reached the route of an encrypted gateway and is not
 *   its client: by another spelling of the path, which the router takes and
 *   gateways do not, or on another port. The application's own handlers on
 *   that route would write to it in plain text. A client of a plain gateway on
 *   another port is served, where there is no such handler.
 */
export function encryptionFor(
  router: BunRouter,
  client: ArrivedClient,
): (() => ChannelHandlerOptions) | "mixed" | "astray" | undefined {
  const gateways = APPLICATIONS.get(router)?.gateways ?? [];
  const encrypted = gateways.filter(
    ({ encryption }) => encryption !== undefined,
  );
  if (encrypted.length === 0) return undefined;
  const serving = gateways.filter(client.isOf);
  const own = serving.find(({ encryption }) => encryption !== undefined);
  if (own !== undefined)
    return serving.every(({ encryption }) => encryption !== undefined)
      ? own.encryption
      : "mixed";
  const reached = client.routes();
  return encrypted.some(({ route }) => reached.includes(route)) &&
    (serving.length === 0 || client.hasOwnHandlers())
    ? "astray"
    : undefined;
}

/** Whether every message of `client` is encrypted, both ways. */
export function isEncryptedClient(client: LogValue): boolean {
  return typeof client === "object" && client !== null && ENCRYPTED.has(client);
}

/**
 * What {@link EncryptedClients} needs of its adapter. `D` is the custom data
 * type of the adapter's clients.
 */
export interface EncryptedClientsOptions<
  D extends object | undefined = object | undefined,
> {
  /** Told of a client whose hello is accepted, before any message of it is read. */
  readonly accepted: (client: WebSocketClient<D>) => void;
  /** The server `client` is connected to. */
  readonly serverOf: (
    client: WebSocketClient<D>,
  ) => BunWebSocketServerType<D> | undefined;
  /** Whether `client.publish()` reaches the client itself, as Bun's `publishToSelf` says. */
  readonly publishToSelf: () => boolean;
  /** Reports the server's own failure to open a hello. */
  readonly failed: (error: Error) => void;
  /** Warns the developer. */
  readonly warn: (message: string) => void;
}

/** What Bun's `send` takes: text, bytes or a `Blob`. */
type SendData = Parameters<WebSocketClient["send"]>[0];

/** Data as Bun's `send` takes it, in a form that can be encrypted. */
function messageOf(data: SendData, method: string): string | Uint8Array {
  if (typeof data === "string") return data;
  if (ArrayBuffer.isView(data))
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  throw new TypeError(
    `client.${method}() on an encrypted gateway: send text, an ArrayBuffer or a view of one`,
  );
}

/**
 * A frame as Bun hands it to a `message` handler. Bun gives it in the socket's
 * `binaryType` (an `ArrayBuffer` or a `Uint8Array` when the application asked
 * for one) and declares a `Buffer` for every type, on purpose: bun-types says
 * "The declared type of `message` is the one of the default `binaryType`"
 * (bun-types 1.5.0).
 */
function asDeclaredFrame(frame: ArrayBuffer | Uint8Array): Buffer<ArrayBuffer> {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- Bun declares a `message` handler's frame a `Buffer` whatever the socket's `binaryType`, and hands it over in that type: this is the frame in the type the application chose
  return frame as Buffer<ArrayBuffer>;
}

/** The socket's own ways to write, under the ones the application is given. */
type Raw = Pick<WebSocketClient, "send" | "close">;

/**
 * The clients of one adapter's encrypted gateways. Each is Bun's own socket
 * with its methods replaced by ones that encrypt, so that Nest, the adapter
 * and the application all write through the same place, in order. What cannot
 * be encrypted is refused.
 */
export class EncryptedClients<
  D extends object | undefined = object | undefined,
> {
  /** The handshake and the keys of each. */
  readonly #sockets: SecureSockets;
  /** Each client's own methods, and the topics it is subscribed to. */
  readonly #clients = new WeakMap<
    object,
    {
      /** The client, in its adapter's data type. */
      client: WebSocketClient<D>;
      raw: Raw;
      topics: Set<string>;
    }
  >();
  /** What opens each client's messages. */
  readonly #encryption = new WeakMap<object, () => ChannelHandlerOptions>();
  /** The servers whose `publish()` reaches these clients. */
  readonly #servers = new WeakSet<object>();
  /** Whether the warning about a close reason was given. */
  #warned = false;

  constructor(
    /** The adapter these clients belong to. */
    private readonly options: EncryptedClientsOptions<D>,
  ) {
    this.#sockets = secureSockets({
      encryption: (ws) => this.#encryption.get(ws)!(),
      // What the client asked for and what it sealed must be the same.
      subprotocol: ({ headers }) =>
        headers
          ?.get("sec-websocket-protocol")
          ?.split(",")
          .map((name) => name.trim())
          .join(),
      failed: options.failed,
      accepted: (ws) => {
        ENCRYPTED.add(ws);
        const entry = this.#clients.get(ws);
        if (entry !== undefined) options.accepted(entry.client);
      },
      raw: {
        send: (ws, frame) => this.#clients.get(ws)!.raw.send(frame, false),
        close: (ws, code, reason) =>
          this.#clients.get(ws)!.raw.close(code, reason),
      },
    });
  }

  /** Whether `client` is one of these, its hello accepted or not. */
  has(client: WebSocketClient<D>): boolean {
    return this.#clients.has(client);
  }

  /**
   * Takes a client that just connected, whose messages `encryption` opens.
   * Nothing leaves in plain text from here on.
   */
  add(
    client: WebSocketClient<D>,
    encryption: () => ChannelHandlerOptions,
  ): void {
    this.#encryption.set(client, encryption);
    this.#replaceMethods(client);
    this.#sockets.begin(client);
  }

  /** Takes a client that cannot be served, and closes it: as one the server cannot encrypt for, or that came by the wrong route. */
  refuse(client: WebSocketClient<D>, why: "mixed" | "astray"): void {
    this.#replaceMethods(client);
    if (why === "mixed") this.#sockets.unavailable(client);
    else this.close(client, 1008, "WRONG_ROUTE");
  }

  /**
   * What `frame` of `client` says, as Bun would have handed it over, in the
   * form of its `binaryType`; `undefined` for its hello, and for a frame that
   * closed it.
   */
  open(
    client: WebSocketClient<D>,
    frame: string | Buffer,
  ): string | Buffer<ArrayBuffer> | undefined {
    const opened = this.#sockets.open(client, frame);
    if (opened === undefined || typeof opened === "string") return opened;
    if (client.binaryType === "arraybuffer")
      return asDeclaredFrame(opened.slice().buffer);
    if (client.binaryType === "uint8array") return asDeclaredFrame(opened);
    const { buffer, byteOffset, byteLength } = opened;
    // Its own memory, which is never shared: the copy is never made.
    return buffer instanceof ArrayBuffer
      ? Buffer.from(buffer, byteOffset, byteLength)
      : Buffer.from(opened);
  }

  /** Forgets `client`, which is closed. */
  end(client: WebSocketClient<D>): void {
    this.#sockets.end(client);
  }

  /** Closes `client` with a reason of the adapter's own, which anyone on the way can read. */
  close(client: WebSocketClient<D>, code: number, reason: string): void {
    this.#sockets.close(client, code, reason);
  }

  /** Puts the methods that encrypt in front of the socket's own. */
  #replaceMethods(client: WebSocketClient<D>): void {
    const sockets = this.#sockets;
    const { publishToSelf } = this.options;
    const topics = new Set<string>();
    this.#clients.set(client, {
      client,
      raw: {
        send: client.send.bind(client),
        close: client.close.bind(client),
      },
      topics,
    });

    const send = (method: string) => (data: SendData) =>
      sockets.transmit(client, messageOf(data, method));
    const publish = (method: string) => (topic: string, data: SendData) => {
      const message = messageOf(data, method);
      const others = sockets.publish(client, topic, message);
      if (!publishToSelf() || !topics.has(topic)) return others;
      const own = sockets.transmit(client, message);
      return others === -1 || own === -1 ? -1 : others + own;
    };
    const heartbeat = (method: "ping" | "pong") => {
      const own = client[method].bind(client);
      return (data?: SendData) => {
        // Not encrypted: a control frame is the protocol's, not the gateway's.
        if (data !== undefined)
          throw new TypeError(
            `client.${method}() on an encrypted gateway: its data would leave in plain text; call it without`,
          );
        return own();
      };
    };
    const methods = {
      send: send("send"),
      sendText: send("sendText"),
      sendBinary: send("sendBinary"),
      publish: publish("publish"),
      publishText: publish("publishText"),
      publishBinary: publish("publishBinary"),
      ping: heartbeat("ping"),
      pong: heartbeat("pong"),
      close: (code?: number, reason?: string) => {
        if (reason !== undefined && reason !== "" && !this.#warned) {
          this.#warned = true;
          this.options.warn(
            "An encrypted gateway closed a client with a reason. It is left out, as it would leave in plain text: give a code from 4000 to 4999, or send an event first",
          );
        }
        sockets.close(client, code);
      },
      // Kept here and not by Bun, whose `publish()` would send these clients
      // plain text.
      subscribe: (topic: string) => {
        this.#reach(this.options.serverOf(client));
        topics.add(topic);
        return true;
      },
      unsubscribe: (topic: string) => topics.delete(topic),
      isSubscribed: (topic: string) => topics.has(topic),
    };
    for (const [name, value] of Object.entries(methods))
      Object.defineProperty(client, name, {
        value,
        configurable: true,
        writable: true,
      });
    Object.defineProperty(client, "subscriptions", {
      get: () => [...topics],
      configurable: true,
    });
  }

  /**
   * Has `server.publish()` reach these clients as well, encrypted for each, and
   * `server.subscriberCount()` count them.
   */
  #reach(server: BunWebSocketServerType | undefined): void {
    if (server === undefined || this.#servers.has(server)) return;
    this.#servers.add(server);
    const publish = server.publish.bind(server);
    const count = server.subscriberCount.bind(server);
    server.publish = (topic, data, compress) => {
      const message = messageOf(data, "publish");
      const plain = publish(topic, data, compress);
      const encrypted = this.#sockets.publish(server, topic, message);
      return plain === -1 || encrypted === -1 ? -1 : plain + encrypted;
    };
    server.subscriberCount = (topic) =>
      count(topic) + this.#sockets.subscribers(server, topic);
  }
}
