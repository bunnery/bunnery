import type {
  LogValue,
  BunHttpAdapter,
  BunWebSocketCreateServerOptions,
  BunWebsocketHandlerFor,
  BunWebSocketNormalOptions,
  BunWebSocketOptions,
  BunWebSocketServerType,
  WebSocketClient,
} from "@bunnery/common";
import type { BunWebSocketEvents } from "@bunnery/common/lib/BunWebSocket";
import type { Thrown } from "@bunnery/common/lib/utils/thrown";
import type { WebSocketAdapter, WsMessageHandler } from "@nestjs/common";
import type { JsonObject, JsonValue } from "@bunnery/common/contract";
import type { Observable, Subscribable, Unsubscribable } from "rxjs";
import { parseJson, readError } from "@bunnery/common/contract";
import { Buffer } from "node:buffer";
import {
  BunWebSocket,
  defineHidden,
  isArray,
  isFunction,
  isNull,
  isObject,
  isString,
  isUndefined,
} from "@bunnery/common";
import { seldom } from "@bunnery/common/lib/utils/secureSockets";
import { Logger } from "@nestjs/common";
import {
  EncryptedClients,
  encryptionFor,
  gatewayCreated,
  isEncryptedClient,
} from "./gatewayEncryption";
import { gatewayRoute } from "./gatewayRoute";
import { watchGateways, wiredServer } from "./gatewayWiring";
import {
  fieldOf,
  hasMethods,
  isObjectLike,
  methodOf,
  readList,
  readObject,
  readValue,
} from "./reflection";
import { ACK_ID, withAckId, withAckIdOf } from "./wsAckId";

/**
 * Marks the `emit` this adapter installs on a client (see `installEmit`), and
 * Nest's `BaseWsExceptionFilter.prototype` once it is patched. Registered
 * (`Symbol.for`), so two copies of this package agree on it.
 */
const ADAPTER_EMIT = Symbol.for("@bunnery/nest/ws-emit");

/**
 * Carries, on the `emit` this adapter installs, the same send that throws
 * instead of logging when the packet cannot be serialised, for the patched
 * `emitMessage` (see {@link routeWsExceptionsThroughEmit}).
 */
const ADAPTER_EMIT_STRICT = Symbol.for("@bunnery/nest/ws-emit-strict");

/**
 * A value a gateway hands the adapter, or one a client sent: an ack's or an
 * event's arguments, a handler's answer and what Nest's transform emits. The
 * adapter only JSON-encodes it, so nothing here can name its type.
 */
// eslint-disable-next-line no-restricted-syntax -- a value a gateway hands the adapter, or one the client sent, which the adapter only JSON-encodes
type WsValue = unknown;

/** Whether `owner` carries the {@link ADAPTER_EMIT} marker: this adapter's `emit`, or a patched prototype. */
function isMarked(owner: object): boolean {
  return fieldOf(owner, ADAPTER_EMIT, (mark) => mark === true);
}

/** `@nestjs/websockets`' `BaseWsExceptionFilter.prototype`, the part patched below; `undefined` when it does not load. */
function readFilterPrototype(module: unknown): object | undefined {
  const websockets = readObject(module);
  const filter =
    websockets && fieldOf(websockets, "BaseWsExceptionFilter", readObject);
  return filter && fieldOf(filter, "prototype", readObject);
}

/**
 * Where a packet that cannot be serialised is reported (see
 * `BunWebSocketAdapter.sendPacket`). A Nest `Logger`, so the application's
 * logger settings (`logger: false` included) apply.
 */
const wsLogger = new Logger("BunWebSocketAdapter");

/** Set once {@link routeWsExceptionsThroughEmit} has run. */
let wsExceptionsRouted = false;

/**
 * Keeps a thrown `WsException` reaching this adapter's clients as an `EVENT`
 * packet through their `emit`, on Nest 12 as on Nest 11 (the user's decision,
 * 2026-10-17: Q4 (a) of the Nest 12 parity plan).
 *
 * Nest 12's `BaseWsExceptionFilter.emitMessage` (nestjs/nest #16366) writes
 * `client.send(JSON.stringify({ event, data }))`, `@nestjs/platform-ws`'s
 * frame, to any client with a numeric `readyState` and a `send`, which Bun's
 * `ServerWebSocket` has, and calls `emit` only otherwise. So `emitMessage` is
 * wrapped, once per process: a client whose `emit` carries
 * {@link ADAPTER_EMIT} gets it called; every other client and an `emitMessage`
 * a filter overrides are left alone.
 *
 * Like the `client.send(JSON.stringify(…))` it replaces, it throws when the
 * payload cannot be serialised, rather than logging and dropping it as
 * `emit` does: Nest 12.2.0's filter (`emitErrorPayload`) catches that and
 * sends the exception again without its `cause`, which echoes the client's
 * message and may be nested too deep for `JSON.stringify`.
 *
 * Nest 11 has no `emitMessage`, and its filter always calls `client.emit`, so
 * it needs no routing. But from 11.2.8 it retries too, by calling `client.emit`
 * from `emitErrorPayload`, so that method is given the strict send in its place.
 *
 * `@nestjs/websockets` is an optional peer, hence the guarded `require`
 * rather than an import; it patches the copy this package resolves.
 */
function routeWsExceptionsThroughEmit(): void {
  if (wsExceptionsRouted) {
    return;
  }
  wsExceptionsRouted = true;
  // Nest 12's `emitMessage(client, event, payload)` sends an `exception`
  // through `client.send` for a native WebSocket, else `client.emit` (absent
  // on Nest 11); `emitErrorPayload(client, payload)` (11.2.8 and later,
  // 12.2.0 and later) sends one again without its `cause` when that throws.
  let proto: object | undefined;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    proto = readFilterPrototype(require("@nestjs/websockets"));
  } catch {
    return;
  }
  if (proto === undefined || isMarked(proto)) {
    return;
  }
  // Nest 11 and 12: the filter's `catch` runs with the event's arguments,
  // so the ack id is in force while it emits (see `wsAckId.ts`).
  const originalCatch = methodOf(proto, "catch");
  if (originalCatch !== undefined) {
    Reflect.set(
      proto,
      "catch",
      function catchWithAckId(this: object, exception: Thrown, host: LogValue) {
        const args = isObjectLike(host) ? methodOf(host, "getArgs") : undefined;
        return withAckIdOf(args ? readList(args.call(host)) : [], () =>
          originalCatch.call(this, exception, host),
        );
      },
    );
  }
  const original = methodOf(proto, "emitMessage");
  const retrying = methodOf(proto, "emitErrorPayload");
  if (original === undefined && retrying !== undefined) {
    Reflect.set(
      proto,
      "emitErrorPayload",
      function emitErrorPayload(
        this: object,
        client: LogValue,
        payload: LogValue,
      ) {
        const emit = isObjectLike(client)
          ? methodOf(client, "emit")
          : undefined;
        const strict = emit && methodOf(emit, ADAPTER_EMIT_STRICT);
        retrying.call(this, strict ? { emit: strict } : client, payload);
      },
    );
    defineHidden(proto, ADAPTER_EMIT, true);
    return;
  }
  if (original === undefined) {
    return;
  }
  Reflect.set(
    proto,
    "emitMessage",
    function emitMessage(
      this: object,
      client: LogValue,
      event: string,
      payload: LogValue,
    ) {
      const emit = isObjectLike(client) ? methodOf(client, "emit") : undefined;
      if (emit !== undefined && isMarked(emit)) {
        // A copy of this package without the strict send has only `emit`.
        const strict = methodOf(emit, ADAPTER_EMIT_STRICT);
        if (strict !== undefined) {
          strict(event, payload);
        } else {
          Reflect.apply(emit, client, [event, payload]);
        }
        return;
      }
      original.call(this, client, event, payload);
    },
  );
  defineHidden(proto, ADAPTER_EMIT, true);
}

/**
 * The shape a NestJS gateway handler may return to push a message back to the
 * client (mirrors `@nestjs/websockets`' `WsResponse`). A handler can also
 * return a bare value, a `Promise`, or an `Observable` of these — all are
 * normalised through the `transform` supplied by NestJS.
 *
 * When `data` is binary (a `Buffer`, any typed array, a `DataView` or an
 * `ArrayBuffer`) the reply is sent as a `BINARY_EVENT` whose payload is the
 * bytes in base64; anything else is sent as an `EVENT`.
 *
 * Any other non-nullish emission is, as with `@nestjs/platform-socket.io`, an
 * automatic acknowledgement: when the packet carried an ack `id` and the
 * handler does **not** take `@Ack()` (`isAckHandledManually` is `false`), it
 * is sent as `ACK [value]`. With `@Ack()` only the handler's own call acks.
 */
export interface WsResponse<T = WsValue> {
  /** The event name the client receives, `data[0]` of the packet. */
  event: string;
  /** The payload, `data[1]` of the packet. Binary payloads travel as base64. */
  data: T;
}

/**
 * NestJS hands `bindMessageHandlers` a `transform` that wraps a handler's
 * return value (value | Promise | Observable) into an `Observable`, so the
 * adapter can subscribe and stream every emission back to the client.
 */
// `data` is whatever a gateway handler returned (NestJS types it `any`), and
// the emissions are forwarded untouched, so neither side can be narrowed.
export type WsResponseTransform = (data: WsValue) => Observable<WsValue>;

/**
 * Event name → argument tuple, describing what may be emitted to (or
 * acknowledged to) a client. The default accepts any event with any
 * arguments; declare one to have `emit` check them:
 *
 * ```ts
 * type ChatEvents = { message: [text: string]; typing: [] };
 * const client = socket as BunNestWebSocketClient<Session, ChatEvents>;
 * client.emit("message", "hi");
 * ```
 */
export type WsEventMap = { [event in string]: unknown[] };

/**
 * One argument as it travels in a binary packet: bytes (any typed array, a
 * `DataView` or an `ArrayBuffer`) become their base64 string; anything else is
 * JSON-encoded as it is.
 */
export type WsEncodedArg<T> = T extends ArrayBufferView | ArrayBuffer
  ? string
  : T;

/** An argument tuple as it travels in a binary packet (see {@link WsEncodedArg}). */
export type WsEncodedArgs<TArgs extends unknown[]> = {
  [K in keyof TArgs]: WsEncodedArg<TArgs[K]>;
};

/**
 * Acknowledgement callback handed to a gateway handler when an `EVENT` or
 * `BINARY_EVENT` packet carries an ack `id`. NestJS's `WsParamsFactory`
 * resolves `@Ack()` to the first function argument, so passing this satisfies
 * that convention.
 *
 * Calling it sends an `ACK` packet with the same `id` and the arguments as
 * `data`. When any argument is binary the packet is a `BINARY_ACK` instead, and
 * each binary argument is base64 — socket.io's rule: the ack type follows the
 * ack's payload, not the type of the event it answers.
 *
 * Like socket.io's, it sends at most once per packet: a second call (or an
 * automatic ack after a manual one) is ignored. A handler that takes it and
 * never calls it sends no ack at all — its return value is not used as one.
 *
 * `TArgs` is the tuple the handler answers with, `unknown[]` when undeclared
 * (the adapter itself sends whatever it is given).
 */
export type WsAckFunction<TArgs extends unknown[] = WsValue[]> = (
  ...args: TArgs
) => void;

/**
 * Sends an event to one client, like a socket.io socket's `emit`. The adapter
 * installs it on every client it hands to a gateway (see
 * {@link BunNestWebSocketClient}); binary arguments make the packet a
 * `BINARY_EVENT`. With a {@link WsEventMap} declared, the event name and its
 * arguments are checked against it.
 */
export type WsEmitFunction<TEvents extends WsEventMap = WsEventMap> = <
  TEvent extends keyof TEvents & string,
>(
  event: TEvent,
  ...args: TEvents[TEvent]
) => boolean;

/**
 * A client as a gateway receives it: Bun's `ServerWebSocket` plus the
 * {@link WsEmitFunction} `emit` the adapter installs. NestJS's default
 * WebSocket exception handler reports errors through `client.emit`, so this is
 * what delivers a thrown `WsException` to the client as an `exception` event.
 *
 * `customWebsocketDataType` is `client.data.custom` (what
 * the `onUpgrade` hook returned as `custom`); `TEvents` optionally types `emit`.
 */
export type BunNestWebSocketClient<
  customWebsocketDataType extends object | undefined = object | undefined,
  TEvents extends WsEventMap = WsEventMap,
> = WebSocketClient<customWebsocketDataType> & {
  /** Sends `[event, ...args]` to this client as an `EVENT`/`BINARY_EVENT` packet. */
  emit: WsEmitFunction<TEvents>;
};

export enum MessageEventTypes {
  CONNECT = 0,
  DISCONNECT = 1,
  EVENT = 2,
  ACK = 3,
  ERROR = 4,
  BINARY_EVENT = 5,
  BINARY_ACK = 6,
}

export interface MessageConnectType {
  /** Packet discriminant. */
  type: MessageEventTypes.CONNECT;
  /** The namespace the packet names; echoed, not routed. */
  namespace: string;
}

export interface MessageDisConnectType {
  /** Packet discriminant. */
  type: MessageEventTypes.DISCONNECT;
  /** The namespace the packet names; echoed, not routed. */
  namespace: string;
}

/**
 * An `EVENT` packet. `TEvent` is the event name and `TArgs` its arguments;
 * both default to "any", which is what an undecoded incoming packet is.
 */
export interface MessageEventType<
  TEvent extends string = string,
  TArgs extends unknown[] = WsValue[],
> {
  /** Packet discriminant. */
  type: MessageEventTypes.EVENT;
  /** The namespace the packet names; echoed in replies, not routed. */
  namespace: string;
  /**
   * Asks for an acknowledgement: the handler receives an ack callback
   * (`@Ack()`), which answers with an `ACK`/`BINARY_ACK` of this id.
   */
  id?: string | number;
  /**
   * `[eventName, ...args]`. As socket.io's adapter maps them, a handler's
   * payload (`@MessageBody()`) is the one argument, an array of them when
   * there are several, and `undefined` when there are none.
   */
  data: [eventName: TEvent, ...eventData: TArgs];
}

/**
 * A `BINARY_EVENT` packet: an {@link MessageEventType} whose `TArgs` travel
 * encoded, each binary argument as base64 ({@link WsEncodedArgs}).
 */
export interface MessageBinaryEventType<
  TEvent extends string = string,
  TArgs extends unknown[] = WsValue[],
> {
  /** Packet discriminant. */
  type: MessageEventTypes.BINARY_EVENT;
  /** The namespace the packet names; echoed in replies, not routed. */
  namespace: string;
  /** Asks for an acknowledgement, as on {@link MessageEventType.id}. */
  id?: string | number;
  /**
   * `[eventName, ...args]`, each binary argument as a base64 string. On
   * receipt those named by {@link binary} are decoded into `Buffer`s, then
   * the arguments become the payload as on {@link MessageEventType.data}.
   */
  data: [eventName: TEvent, ...eventData: WsEncodedArgs<TArgs>];
  /**
   * Which arguments are base64: their positions after the event name (`0` is
   * the first argument). The adapter always sends it. A packet received
   * without it is read as carrying only binary arguments, so every string
   * argument is decoded.
   */
  binary?: number[];
}

/** An `ACK` packet answering an event; `TArgs` is what the ack was called with. */
export interface MessageAckType<TArgs extends unknown[] = WsValue[]> {
  /** Packet discriminant. */
  type: MessageEventTypes.ACK;
  /** The namespace the packet names. */
  namespace: string;
  /** The id of the event this acknowledges. */
  id: string | number;
  /** Whatever the handler passed to its ack callback, in order. */
  data: TArgs;
}

export interface MessageErrorType {
  /** Packet discriminant. */
  type: MessageEventTypes.ERROR;
  /** The namespace the packet names. */
  namespace: string;
  /** The error message. */
  data: string;
}

/** A `BINARY_ACK` packet: an {@link MessageAckType} with `TArgs` encoded. */
export interface MessageBinaryAckType<TArgs extends unknown[] = WsValue[]> {
  /** Packet discriminant. */
  type: MessageEventTypes.BINARY_ACK;
  /** The namespace the packet names. */
  namespace: string;
  /** The id of the event this acknowledges. */
  id: string | number;
  /** The ack callback's arguments, each binary one as a base64 string. */
  data: WsEncodedArgs<TArgs>;
  /** Positions in {@link data} of the base64 arguments; the adapter always sends it. */
  binary?: number[];
}

/**
 * Every packet shape, keyed by its {@link MessageEventTypes} discriminant.
 * `TEvent`/`TArgs` flow into the event and ack packets.
 */
export interface MessagePacketMap<
  TEvent extends string = string,
  TArgs extends unknown[] = WsValue[],
> {
  /** `CONNECT` (0). */
  [MessageEventTypes.CONNECT]: MessageConnectType;
  /** `DISCONNECT` (1). */
  [MessageEventTypes.DISCONNECT]: MessageDisConnectType;
  /** `EVENT` (2). */
  [MessageEventTypes.EVENT]: MessageEventType<TEvent, TArgs>;
  /** `ACK` (3). */
  [MessageEventTypes.ACK]: MessageAckType<TArgs>;
  /** `ERROR` (4). */
  [MessageEventTypes.ERROR]: MessageErrorType;
  /** `BINARY_EVENT` (5). */
  [MessageEventTypes.BINARY_EVENT]: MessageBinaryEventType<TEvent, TArgs>;
  /** `BINARY_ACK` (6). */
  [MessageEventTypes.BINARY_ACK]: MessageBinaryAckType<TArgs>;
}

/**
 * The packet for one (or a union of) {@link MessageEventTypes}:
 * `MessagePacket<MessageEventTypes.ACK, never, [string]>` is an `ACK` whose
 * `data` is `[string]`.
 */
export type MessagePacket<
  TType extends MessageEventTypes,
  TEvent extends string = string,
  TArgs extends unknown[] = WsValue[],
> = MessagePacketMap<TEvent, TArgs>[TType];

/** Any packet, as it arrives before its `type` is inspected. */
export type MessageFormat = MessagePacket<MessageEventTypes>;

export type BunWebsocketHttpAdapter<
  customWebsocketDataType extends object | undefined = object | undefined,
  routesType extends string = never,
> = Pick<
  InstanceType<typeof BunHttpAdapter<customWebsocketDataType, routesType>>,
  "instance" | "getBunServer"
>;

/**
 * How much of a client's traffic the adapter takes on at once, as
 * `@nestjs/platform-ws` 12.2.0's `WsAdapter` options of the same names. Both
 * apply per connection, on every Nest version.
 */
export interface BunWebSocketAdapterFlowOptions {
  /**
   * How many messages of one client are handled at the same time (per
   * gateway the client is bound to); later ones wait, in order, for a slot. A
   * message holds its slot until every handler result it started has
   * completed or errored, so a handler returning an Observable that never
   * completes holds one for as long as the client stays. `Infinity` lifts the
   * limit; anything else must be at least `1`.
   *
   * Where Bun's `ServerWebSocket` has no `pause()`/`resume()` (before Bun
   * 1.4.4), reading cannot pause while messages wait, so the waiting messages
   * are capped instead: a client whose waiting messages come to more than
   * `maxSendBufferSize` bytes is disconnected, as for the send side.
   *
   * @default 1000
   */
  maxConcurrentMessages?: number;
  /**
   * How many bytes may be queued for a client that does not read what it is
   * sent before the adapter disconnects it (`terminate()`, logged as a
   * warning). Bun's own `backpressureLimit` (`wsOptions`, 16 MB by default)
   * caps the queue first: a reply Bun drops at that limit disconnects the
   * client too, so a slow reader never loses a reply silently. `0` lifts this
   * limit, leaving Bun's (which then drops what does not fit).
   *
   * Independently of it, reading from a client pauses while more than 1 MB is
   * queued for it or while its messages wait for a slot, and resumes once it
   * has caught up (where Bun's `ServerWebSocket` has `pause()`/`resume()`).
   * Where it has not (before Bun 1.4.4), the same number of bytes caps the
   * messages waiting for a slot (each counted as its size plus 128 bytes): a
   * client over it is disconnected the same way. `0` lifts that cap too.
   *
   * @default 134217728 (128 MB)
   */
  maxSendBufferSize?: number;
}

export interface BunWebSocketAdapterOptionsFromHttpAdapter<
  customWebsocketDataType extends object | undefined = object | undefined,
  routesType extends string = never,
> extends BunWebSocketAdapterFlowOptions {
  /**
   * The HTTP adapter to ride on. The adapter sources its router and shared
   * `Bun.serve` server from it, so gateway upgrades flow through the app's
   * existing server.
   */
  httpAdapter: BunWebsocketHttpAdapter<customWebsocketDataType, routesType>;
  /**
   * Extra {@link BunWebSocket} options layered on top of the ones derived from
   * `httpAdapter`; every field given wins. `router` and `getServer` default to
   * the HTTP adapter's, and `{ newInstance: true, listen }` binds a dedicated
   * server instead of riding the HTTP adapter's. The
   * {@link BunWebSocketAdapterFlowOptions} are read here too (this is where
   * `BunHttpAdapter`'s `websocket` option puts them); a top-level one wins.
   */
  localOptions?: BunWebSocketOptions<customWebsocketDataType, routesType> &
    BunWebSocketAdapterFlowOptions;
}

export type BunWebSocketAdapterNormalOptions<
  customWebsocketDataType extends object | undefined = object | undefined,
  routesType extends string = never,
> = BunWebSocketOptions<customWebsocketDataType, routesType> &
  BunWebSocketAdapterFlowOptions & {
    /**
     * Optional HTTP adapter to source the router from. With `newInstance: true`
     * the adapter still binds its own server on `listen.port`, but defaults its
     * router to `httpAdapter.instance` when no explicit `router` is given. With
     * `newInstance: false` it defaults `router` likewise, while `getServer` still
     * decides the server.
     */
    httpAdapter?: BunWebsocketHttpAdapter<customWebsocketDataType, routesType>;
  };

export type BunWebSocketAdapterOptions<
  customWebsocketDataType extends object | undefined = object | undefined,
  routesType extends string = never,
> =
  | BunWebSocketAdapterOptionsFromHttpAdapter<
      customWebsocketDataType,
      routesType
    >
  | BunWebSocketAdapterNormalOptions<customWebsocketDataType, routesType>;

/**
 * The options NestJS passes to {@link BunWebSocketAdapter.create}: a gateway's
 * `@WebSocketGateway()` metadata, plus the `server` it adds when creating a
 * namespace on an existing one.
 */
export interface BunWebSocketGatewayOptions<
  customWebsocketDataType extends object | undefined = object | undefined,
> {
  /** Gateway namespace, served as a URL path below {@link path}. */
  namespace?: string;
  /** Gateway URL path (default `"/"`). */
  path?: string;
  /** socket.io transports; accepted for compatibility, unused. */
  transport?: string[];
  /** The server a namespaced `create()` call reuses, when NestJS passes one. */
  server?: BunWebSocketServerType<customWebsocketDataType> | undefined;
  // Any other `@WebSocketGateway()` option (`cors`, custom keys, ...): NestJS
  // forwards the metadata as it was written, so its values are not knowable.
  [key: string]: LogValue;
}

/** One `bindClientConnect` registration, kept so `close()` can detach it. */
interface ConnectBinding<customWebsocketDataType extends object | undefined> {
  /** The server NestJS passed (what `create()` returned for the gateway). */
  server: BunWebSocketServerType<customWebsocketDataType> | undefined;
  /** The `connect` listener registered for the gateway. */
  listener: (client: WebSocketClient<customWebsocketDataType>) => void;
}

/** The route a server-creating `create()` call registered, per server. */
interface ServerRoute<customWebsocketDataType extends object | undefined> {
  /** What `create()` returned. */
  server: BunWebSocketServerType<customWebsocketDataType> | undefined;
  /** The URL path the gateway serves, from its `path` option (default `"/"`). */
  route: string;
  /** The port it was created for: its own, or `0` on the shared server. */
  port: number;
  /** The server as Nest tells servers apart (`wiredServer()`); `undefined` without Nest. */
  wired: string | undefined;
}

/**
 * One upgrade route a `create()` call registered, kept so `close()` and
 * `dispose()` can unregister it, as `@nestjs/platform-ws` removes its
 * `upgrade` listener on dispose (Nest 12.0.2, 9847b5443).
 */
interface GatewayRoute<customWebsocketDataType extends object | undefined> {
  /** What `create()` returned: the server the gateway was created for. */
  server: BunWebSocketServerType<customWebsocketDataType> | undefined;
  /** The route pattern `create()` passed to `router.ws()`. */
  route: string;
  /**
   * The `BunWebSocket` the route was registered on: the router's at
   * `create()` time, normally the adapter itself.
   */
  owner: Pick<BunWebSocket<customWebsocketDataType>, "removeRouteHandler">;
}

/**
 * An argument list as this adapter sends it in a binary packet, each binary
 * argument as its base64 string: what {@link WsEncodedArgs} describes, read
 * per element, since a loop cannot carry a tuple's positions.
 */
type EncodedArgs<TArgs extends unknown[]> = (TArgs[number] | string)[];

/** A `BINARY_EVENT` packet as this adapter builds it (see {@link EncodedArgs}). */
type OutgoingBinaryEvent<TEvent extends string, TArgs extends unknown[]> = Omit<
  MessageBinaryEventType<TEvent, TArgs>,
  "data"
> & { data: [eventName: TEvent, ...eventData: EncodedArgs<TArgs>] };

/**
 * An `ACK` packet as this adapter builds it: its `id` is the one the event
 * carried, echoed as the JSON it was.
 */
type OutgoingAck<TArgs extends unknown[]> = Omit<
  MessageAckType<TArgs>,
  "id"
> & {
  id: JsonValue;
};

/** A `BINARY_ACK` packet as this adapter builds it (see {@link EncodedArgs}, {@link OutgoingAck}). */
type OutgoingBinaryAck<TArgs extends unknown[]> = Omit<
  MessageBinaryAckType<TArgs>,
  "data" | "id"
> & { id: JsonValue; data: EncodedArgs<TArgs> };

/** Whether a parsed packet is a JSON object, the only shape a packet has. */
function isJsonObject(value: JsonValue): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The arguments of any of a `BunWebSocket`'s events: each starts with the client. */
type EventArgs<D extends object | undefined> = Parameters<
  BunWebSocketEvents<D>[keyof BunWebSocketEvents<D>]
>;

/** Whether `value` is bytes: any typed array, a `DataView` or an `ArrayBuffer`. */
function isBinary(value: unknown): value is ArrayBufferView | ArrayBuffer {
  return ArrayBuffer.isView(value) || value instanceof ArrayBuffer;
}

/** Encodes bytes as base64. */
function toBase64(value: ArrayBufferView | ArrayBuffer): string {
  return (
    value instanceof ArrayBuffer
      ? Buffer.from(value)
      : Buffer.from(value.buffer, value.byteOffset, value.byteLength)
  ).toString("base64");
}

/**
 * The arguments with binary ones as base64, and the positions of those
 * (empty when none is binary) — the `binary` list of a binary packet.
 */
function encodeArgs<TArgs extends unknown[]>(
  args: TArgs,
): { binary: number[]; encoded: EncodedArgs<TArgs> } {
  const binary: number[] = [];
  const encoded: EncodedArgs<TArgs> = [];
  for (const [index, arg] of args.entries()) {
    if (isBinary(arg)) {
      binary.push(index);
      encoded.push(toBase64(arg));
    } else {
      encoded.push(arg);
    }
  }
  return { binary, encoded };
}

/**
 * The inverse of {@link encodeArgs}: decodes the base64 arguments of a binary
 * packet into `Buffer`s. `positions` is the packet's `binary` list; a packet
 * without one is taken to carry only binary arguments, so every string is
 * decoded. Anything else is left as it is.
 */
function decodeArgs(
  args: JsonValue[],
  positions: JsonValue | undefined,
): (JsonValue | Buffer)[] {
  const marked = Array.isArray(positions)
    ? new Set(positions.filter((position) => Number.isInteger(position)))
    : undefined;
  return args.map((arg, index) =>
    isString(arg) && (marked === undefined || marked.has(index))
      ? Buffer.from(arg, "base64")
      : arg,
  );
}

/**
 * A handler's payload from an event's arguments, as socket.io's `IoAdapter`
 * maps them: the one argument, an array when there are several, `undefined`
 * when there are none.
 */
function argsToPayload<T>(args: T[]): T | T[] | undefined {
  return args.length <= 1 ? args[0] : args;
}

/** `maxConcurrentMessages` by default: platform-ws 12.2.0's `DEFAULT_MAX_CONCURRENT_MESSAGES`. */
const DEFAULT_MAX_CONCURRENT_MESSAGES = 1000;

/** `maxSendBufferSize` by default, as platform-ws 12.2.0's (128 MB). */
const DEFAULT_MAX_SEND_BUFFER_SIZE = 128 * 1024 * 1024;

/** Reading from a client pauses while more than this is queued for it (platform-ws 12.2.0). */
const SEND_BUFFER_HIGH_WATER_MARK = 1024 * 1024;

/**
 * What a waiting message is counted as beyond its own bytes, where the
 * waiting messages are capped (a socket that cannot pause): the list entry
 * and the frame's object, measured at 94 to 123 bytes on Bun 1.4.2 and 1.5,
 * so that empty messages count too.
 */
const WAITING_MESSAGE_OVERHEAD = 128;

/** `WebSocket.OPEN`: the only `readyState` in which a client's messages are handled. */
const OPEN_STATE = 1;

/** A frame as Bun hands it to the `message` handler. */
type WsFrameData = string | Buffer;

/**
 * The parts of Bun's `ServerWebSocket` the flow control uses. `pause` and
 * `resume` (which stop and restart reading from the client) are read as a
 * capability: the Bun 1.4.4 runtime has them, `bun-types` 1.4.3 does not
 * declare them, and without them the adapter only bounds and caps.
 */
interface FlowControlledSocket {
  /** `WebSocket` ready state; `1` is open. */
  readonly readyState: number;
  /** Bytes queued for the client and not yet written to the socket. */
  getBufferedAmount?: () => number;
  /** Stops reading from the client. */
  pause?: () => void;
  /** Starts reading from the client again. */
  resume?: () => void;
  /** Closes the connection at once, without a closing handshake. */
  terminate?: () => void;
  /** Closes the connection with the closing handshake. */
  close?: (code?: number, reason?: string) => void;
}

/** A message waiting for a free slot (see `maxConcurrentMessages`), oldest first. */
interface WaitingMessage {
  /** The frame as received. */
  data: WsFrameData;
  /** What it counts toward {@link ClientFlow.waitingBytes}: `0` where the waiting messages are not capped. */
  size: number;
  /** The message that arrived after this one. */
  next: WaitingMessage | undefined;
}

/**
 * What one message's handlers report back: `track()` is called once per
 * handler result it starts and returns that result's `settle`; the message's
 * slot is freed once every result settled. `subscriptions` holds the
 * Observables still running, unsubscribed when the client disconnects.
 */
interface MessageScope {
  /** Registers a handler result; call the function it returns once it completes or errors. */
  track: () => () => void;
  /** Handler results still subscribed to. */
  subscriptions: Set<Unsubscribable>;
}

/**
 * The flow-control state of one `bindMessageHandlers` binding (one client,
 * one gateway), from the binding until the client disconnects.
 */
interface ClientFlow {
  /** Messages being handled: started, with a handler result not yet settled. */
  active: number;
  /** The oldest message waiting for a slot. */
  head: WaitingMessage | undefined;
  /** The newest message waiting for a slot. */
  tail: WaitingMessage | undefined;
  /**
   * The waiting messages' sizes added up, where they are capped (a socket
   * without `pause()`/`resume()`); `0` elsewhere.
   */
  waitingBytes: number;
  /** Set while the drain loop runs, so a result settling synchronously does not re-enter it. */
  draining: boolean;
  /** Set when the client disconnects: nothing more is handled. */
  closed: boolean;
  /** Handler results still subscribed to, across the binding's messages. */
  subscriptions: Set<Unsubscribable>;
  /** Handles one message; `scope` tracks its handler results. */
  handle: (data: WsFrameData, scope: MessageScope) => void;
}

/**
 * The `maxConcurrentMessages` an adapter runs with: the option, else the
 * default. Fails at construction on a value that would never handle a
 * message (`0`, a negative, `NaN`).
 */
function resolveMaxConcurrentMessages(value: number | undefined): number {
  if (isUndefined(value)) {
    return DEFAULT_MAX_CONCURRENT_MESSAGES;
  }
  if (!(typeof value === "number" && value >= 1)) {
    throw new TypeError(
      `BunWebSocketAdapter: maxConcurrentMessages must be at least 1 (or Infinity), got ${String(value)}`,
    );
  }
  return value;
}

/** The `maxSendBufferSize` an adapter runs with: the option, else the default; `0` lifts it. */
function resolveMaxSendBufferSize(value: number | undefined): number {
  if (isUndefined(value)) {
    return DEFAULT_MAX_SEND_BUFFER_SIZE;
  }
  if (!(typeof value === "number" && value >= 0)) {
    throw new TypeError(
      `BunWebSocketAdapter: maxSendBufferSize must be 0 or more (0 lifts it), got ${String(value)}`,
    );
  }
  return value;
}

/**
 * Raises Bun's `backpressureLimit` (16 MB by default), past which Bun drops
 * what is sent, to `maxSendBufferSize`, so a client is queued for up to that
 * much and then disconnected, as on platform-ws, rather than losing replies
 * at 16 MB. A `backpressureLimit` given in `wsOptions` wins; with
 * `maxSendBufferSize: 0`, Bun's own default stays.
 */
function withBackpressureLimit<TOptions extends { wsOptions?: object }>(
  options: TOptions,
  maxSendBufferSize: number,
): TOptions {
  if (
    !maxSendBufferSize ||
    (isObject(options.wsOptions) && "backpressureLimit" in options.wsOptions)
  ) {
    return options;
  }
  return {
    ...options,
    wsOptions: { backpressureLimit: maxSendBufferSize, ...options.wsOptions },
  };
}

/** Whether Bun's socket can stop and restart reading from the client (Bun 1.4.4 and later). */
function canPause(
  client: FlowControlledSocket,
): client is FlowControlledSocket &
  Required<Pick<FlowControlledSocket, "pause" | "resume">> {
  return isFunction(client.pause) && isFunction(client.resume);
}

/** What a message waiting for a slot is counted as: its bytes plus {@link WAITING_MESSAGE_OVERHEAD}. */
function waitingSize(data: WsFrameData): number {
  return (
    (isString(data) ? Buffer.byteLength(data) : data.byteLength) +
    WAITING_MESSAGE_OVERHEAD
  );
}

/** Bytes queued for `client`; `0` where Bun's socket cannot say. */
function bufferedAmount(client: FlowControlledSocket): number {
  return isFunction(client.getBufferedAmount) ? client.getBufferedAmount() : 0;
}

/**
 * NestJS WebSocket adapter over Bun's native WebSockets, speaking a
 * socket.io-shaped JSON packet protocol ({@link MessageEventTypes}).
 *
 * How it maps NestJS's gateway options, compared with `@nestjs/platform-ws`:
 *
 * - **`path` and `namespace` are URL paths.** A gateway serves connections
 *   whose URL path is `path` followed by `namespace` (`{ path: "/ws" }` →
 *   `/ws`, `{ namespace: "/chat" }` → `/chat`, both → `/ws/chat`; neither →
 *   `/`), and a path no gateway serves refuses the upgrade. platform-ws has
 *   `path` but no namespaces. Gateways with the same `path` and no
 *   `namespace` share their connections.
 * - **A port is a boundary.** `@WebSocketGateway(port)` binds a dedicated
 *   server on that port, and the gateway handles only clients that server
 *   accepted (`client.data.port === port`); a gateway on port `0` (or none)
 *   handles only clients of the server it rides on — the HTTP adapter's —
 *   read when the client connects. Two gateways on the same path but
 *   different ports never see each other's clients, as with socket.io, where
 *   each port is its own server. A mismatched client runs none of the
 *   gateway's connection, message or disconnect hooks. A client with no
 *   recorded port is refused by a gateway on an explicit port and accepted by
 *   one on port `0`.
 * - **Exceptions reach the client.** Every client a gateway receives gets an
 *   `emit(event, ...args)` ({@link BunNestWebSocketClient}), which NestJS's
 *   default exception handler calls: a thrown `WsException("nope")` arrives as
 *   an `EVENT` packet `["exception", { status: "error", message: "nope",
 *   cause }]`, as with socket.io. On Nest 12, whose handler would write
 *   platform-ws's `{ event, data }` frame instead, the adapter routes it
 *   through `emit` (see `routeWsExceptionsThroughEmit`). An exception filter
 *   can replace that.
 * - **A reply that cannot be serialised is logged, not sent.** A circular
 *   value, a `BigInt`, or a client payload nested too deep for
 *   `JSON.stringify` is logged through Nest's `Logger` and dropped, as on
 *   platform-ws; the connection stays open.
 * - **Acks follow `@nestjs/platform-socket.io`.** For a packet with an ack
 *   `id`, a handler declaring `@Ack()` (`isAckHandledManually`) acks only by
 *   calling it; any other handler's non-`WsResponse`, non-nullish return (each
 *   emission of a Promise or Observable) is sent as the ack. Either way an ack
 *   is sent at most once per packet, and a `WsResponse` is always emitted.
 * - **`close(server)` never stops a server it does not own.** On the HTTP
 *   adapter's shared server it closes the adapter's WebSocket connections and
 *   detaches the gateways bound there, leaving the HTTP server to the HTTP
 *   adapter; a dedicated server (a gateway port, or `newInstance`) is stopped.
 * - **A gateway with `@Encrypted()`** (`@bunnery/nest/encryption`) hears of a
 *   client once its connection is encrypted: `handleConnection`, the messages
 *   and `handleDisconnect` follow that, and a client that is refused before
 *   is never seen. Whatever is then written to it is encrypted, or refused.
 */
export class BunWebSocketAdapter<
  customWebsocketDataType extends object | undefined = object | undefined,
  routesType extends string = never,
>
  extends BunWebSocket<customWebsocketDataType>
  implements
    WebSocketAdapter<
      BunWebSocketServerType<customWebsocketDataType> | undefined,
      WebSocketClient<customWebsocketDataType>,
      BunWebSocketGatewayOptions<customWebsocketDataType>
    >
{
  /** Whether this adapter owns the server `getServer()` returns (`newInstance: true`). */
  private readonly _ownsServer: boolean;

  /**
   * The route of the gateway currently being wired. NestJS calls `create()`
   * immediately before `bindClientConnect()` (synchronously, per gateway), so
   * this carries the route from one to the other; `bindClientConnect` consumes
   * it. `undefined` means NestJS reused an existing server without calling
   * `create()`, and the route is looked up in {@link _serverRoutes}.
   */
  private _pendingConnectRoute: string | undefined = undefined;

  /**
   * The port of the gateway currently being wired, carried from `create()` to
   * `bindClientConnect()` like {@link _pendingConnectRoute}: the explicit port,
   * or `0` for one riding the shared server. `undefined` when NestJS skipped
   * `create()`; the port is then read from the server handle.
   */
  private _pendingConnectPort: number | undefined = undefined;

  /** Routes registered by server-creating `create()` calls, oldest first. */
  private readonly _serverRoutes: ServerRoute<customWebsocketDataType>[] = [];

  /**
   * The upgrade routes `create()` registered that `close()` or `dispose()`
   * has not unregistered yet, oldest first. A pattern is unregistered once
   * no entry for it is left, so two gateways sharing a path keep it until
   * both of their servers are closed.
   */
  private _gatewayRoutes: GatewayRoute<customWebsocketDataType>[] = [];

  /** Every `bindClientConnect` registration still attached. */
  private _bindings: ConnectBinding<customWebsocketDataType>[] = [];

  /** Servers `create()` bound on a port of their own (gateway ports). */
  private readonly _dedicatedServers = new Set<
    BunWebSocketServerType<customWebsocketDataType>
  >();

  /** Open connections this adapter has accepted, for `close()`. */
  private readonly _clients = new Set<
    WebSocketClient<customWebsocketDataType>
  >();

  /**
   * How many messages of one client (per gateway binding) are handled at
   * once; see {@link BunWebSocketAdapterFlowOptions.maxConcurrentMessages}.
   */
  protected readonly maxConcurrentMessages: number;

  /**
   * Bytes that may be queued for a client before it is disconnected, `0` for
   * no limit; see {@link BunWebSocketAdapterFlowOptions.maxSendBufferSize}.
   */
  protected readonly maxSendBufferSize: number;

  /** Each client's `bindMessageHandlers` bindings still attached, for pausing and resuming it. */
  private readonly _flows = new WeakMap<
    WebSocketClient<customWebsocketDataType>,
    ClientFlow[]
  >();

  /** Clients this adapter paused reading from (see {@link updatePaused}). */
  private readonly _paused = new WeakSet<
    WebSocketClient<customWebsocketDataType>
  >();

  /** The clients of encrypted gateways, once there was one. */
  private _encrypted: EncryptedClients<customWebsocketDataType> | undefined =
    undefined;

  /** Whether to report another client that was closed on arrival. */
  private readonly _mayReport = seldom();

  constructor(
    /**
     * Adapter configuration. Two shapes are accepted:
     * {@link BunWebSocketAdapterOptionsFromHttpAdapter} (`{ httpAdapter,
     * localOptions? }`) rides on the HTTP adapter's shared server, while
     * {@link BunWebSocketAdapterNormalOptions} either binds a dedicated server
     * on its own `listen.port` (`newInstance: true`) or rides on the server
     * `getServer` returns (`newInstance: false`). There is no default port:
     * a shape that names no server throws.
     */
    options: BunWebSocketAdapterOptions<customWebsocketDataType, routesType>,
  ) {
    // Before Nest builds the gateways' exception filters: it binds each
    // filter's `catch` then, so a later patch would miss a custom filter.
    routeWsExceptionsThroughEmit();
    watchGateways();
    // A top-level flow option wins over one inside `localOptions`, which is
    // where `BunHttpAdapter`'s `websocket` option puts it.
    const local = "localOptions" in options ? options.localOptions : undefined;
    const maxConcurrentMessages = resolveMaxConcurrentMessages(
      options.maxConcurrentMessages ?? local?.maxConcurrentMessages,
    );
    const maxSendBufferSize = resolveMaxSendBufferSize(
      options.maxSendBufferSize ?? local?.maxSendBufferSize,
    );
    const resolved = withBackpressureLimit(
      resolveAdapterOptions(options),
      maxSendBufferSize,
    );
    super(resolved);
    this._ownsServer = resolved.newInstance;
    this.maxConcurrentMessages = maxConcurrentMessages;
    this.maxSendBufferSize = maxSendBufferSize;

    this.on("connect", (client) => {
      this._clients.add(client);
    });
    this.on("disconnect", (client) => {
      this._clients.delete(client);
    });
    // Bun calls `drain` as what was queued for a client is written out: the
    // moment a client paused for its unread replies may be read again.
    this.on("drain", (client) => {
      this.updatePaused(client);
    });
  }

  /**
   * Emits an event of a connection, as `BunWebSocket` does. For a client of an
   * encrypted gateway, `connect` and `open` wait until its connection is
   * encrypted, a `message` is what the client said and not what was on the
   * wire, and a client that never got that far is not heard of at all.
   */
  public override emit<
    E extends keyof BunWebSocketEvents<customWebsocketDataType>,
  >(
    event: E,
    ...args: Parameters<BunWebSocketEvents<customWebsocketDataType>[E]>
  ): boolean {
    const call: EventArgs<customWebsocketDataType> = args;
    const client = call[0];
    if (event === "connect") this.encryptClient(client);
    const encrypted = this._encrypted;
    if (encrypted === undefined || !encrypted.has(client))
      return super.emit(event, ...args);

    if (event === "message") {
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the `message` event's second argument: the frame Bun handed over
      const said = encrypted.open(client, args[1] as WsFrameData);
      return said === undefined ? false : super.emit("message", client, said);
    }
    if (event === "disconnect") {
      encrypted.end(client);
      this._clients.delete(client);
    }
    return isEncryptedClient(client) && event !== "connect" && event !== "open"
      ? super.emit(event, ...args)
      : false;
  }

  /**
   * Takes over the connection of `client` when its gateways are encrypted.
   * The clients of other gateways are left as Bun made them.
   */
  private encryptClient(
    client: WebSocketClient<customWebsocketDataType>,
  ): void {
    const encryption = encryptionFor(this.router, {
      isOf: ({ route, port }) =>
        this.connectionMatchesRoute(client, route) &&
        this.connectionMatchesPort(client, port),
      routes: () => this.matchedRoutes(client),
      hasOwnHandlers: () => this.hasOwnHandlers(client),
    });
    if (encryption === undefined) return;
    this._encrypted ??= new EncryptedClients({
      accepted: (ready) => {
        super.emit("connect", ready);
        super.emit("open", ready);
      },
      serverOf: (one) => this.serverOf(one),
      publishToSelf: () => this.wsHandler.publishToSelf === true,
      failed: (error) => {
        wsLogger.error("A client's hello could not be opened");
        wsLogger.error(error);
      },
      warn: (message) => wsLogger.warn(message),
    });
    // Known from the start, so that `close()` closes one that says nothing.
    this._clients.add(client);
    if (typeof encryption === "function") {
      this._encrypted.add(client, encryption);
      return;
    }
    // Anyone can connect, again and again.
    if (this._mayReport())
      wsLogger.error(
        encryption === "mixed"
          ? `A client of ${client.data.path} was closed: it reaches an encrypted gateway and one that is not, which name the same server by different ports. Put @Encrypted() on both, or give them different paths`
          : `A client of ${client.data.path} on port ${client.data.port} was closed: it reached the route of an encrypted gateway, and is not a client of that gateway. Call it by the gateway's own path, letter for letter, and port`,
      );
    this._encrypted.refuse(client, encryption);
  }

  /** The routes that the path of `client` matches: the one it was upgraded by, and any other the router finds. */
  private matchedRoutes(
    client: WebSocketClient<customWebsocketDataType>,
  ): string[] {
    const { route, host, originalUrl, path } = client.data;
    const routes = this.router.routes();
    return [
      route ?? path,
      ...this.router
        .getMatchedLayers({
          requestHost: host,
          requestMethod: "GET",
          requestUrl: originalUrl ?? path,
        })
        .map(({ routeIndex }) => String(routes[routeIndex]?.path)),
    ];
  }

  /** Whether `router.ws()` gave the route of `client` a handler beside the gateways'. */
  private hasOwnHandlers({
    data,
  }: WebSocketClient<customWebsocketDataType>): boolean {
    const route = data.route ?? data.path;
    const served = this.wsRoutes().find(({ path }) => path === route);
    const gateways = this._gatewayRoutes.some((entry) => entry.route === route);
    return (served?.handlers ?? 0) > (gateways ? 1 : 0);
  }

  /** The server that accepted `client`. */
  private serverOf(
    client: WebSocketClient<customWebsocketDataType>,
  ): BunWebSocketServerType<customWebsocketDataType> | undefined {
    const port = client.data?.port;
    return (
      [...this._dedicatedServers].find((server) => server.port === port) ??
      this.getServer()
    );
  }

  /** Whether `client` (by its connect path) belongs to `route`. */
  private connectionMatchesRoute(
    client: WebSocketClient<customWebsocketDataType>,
    route: string,
  ): boolean {
    if (route === "/*") {
      return true;
    }
    const path = client?.data?.path ?? "/";
    if (route.endsWith("/*")) {
      const base = route.slice(0, -2);
      return path === base || path.startsWith(`${base}/`);
    }
    return path === route;
  }

  /**
   * Whether `client` arrived on the server of a gateway on `port`: for an
   * explicit port, `client.data.port === port` (a client with no port is
   * refused); for port `0`, the port {@link getServer} is bound to now (a
   * client with no port is accepted).
   */
  private connectionMatchesPort(
    client: WebSocketClient<customWebsocketDataType>,
    port: number,
  ): boolean {
    const clientPort = client?.data?.port;
    if (port > 0) {
      return clientPort === port;
    }
    // Read at connection time: the shared server may not have been listening
    // when the gateway was created.
    return clientPort === undefined || clientPort === this.getServer()?.port;
  }

  /**
   * The port of a gateway NestJS bound to `server` without a `create()` call:
   * a dedicated server's own port, or `0` for the shared server.
   */
  private portForServer(
    server: BunWebSocketServerType<customWebsocketDataType> | undefined,
  ): number {
    return server && this._dedicatedServers.has(server)
      ? Number(server.port)
      : 0;
  }

  /** Whether `server` is the shared server this adapter rides on but does not own. */
  private isSharedServer(
    server: BunWebSocketServerType<customWebsocketDataType> | undefined,
  ): boolean {
    return (
      !this._ownsServer &&
      (isUndefined(server) || server === this.getServer()) &&
      !(server && this._dedicatedServers.has(server))
    );
  }

  /** Whether two server handles name the same server (`undefined` is the shared one). */
  private isSameServer(
    a: BunWebSocketServerType<customWebsocketDataType> | undefined,
    b: BunWebSocketServerType<customWebsocketDataType> | undefined,
  ): boolean {
    return a === b || (this.isSharedServer(a) && this.isSharedServer(b));
  }

  /**
   * Installs {@link WsEmitFunction} as `client.emit` (once). NestJS's exception
   * handler only reports an error when the client has an `emit`.
   */
  private installEmit(
    client: WebSocketClient<customWebsocketDataType>,
  ): BunNestWebSocketClient<customWebsocketDataType> {
    routeWsExceptionsThroughEmit();
    if (
      hasMethods<Pick<BunNestWebSocketClient<customWebsocketDataType>, "emit">>(
        client,
        ["emit"],
      )
    ) {
      return client;
    }
    const emit: WsEmitFunction = (event, ...args) =>
      this.sendPacket(
        client,
        this.eventPacket(
          client?.data?.path ?? "/",
          String(event),
          args.length === 1 ? [withAckId(String(event), args[0])] : args,
        ),
      );
    defineHidden(emit, ADAPTER_EMIT, true);
    defineHidden(
      emit,
      ADAPTER_EMIT_STRICT,
      (event: string, payload: LogValue) => {
        this.sendPacket(
          client,
          this.eventPacket(client?.data?.path ?? "/", event, [
            withAckId(event, payload),
          ]),
          true,
        );
      },
    );
    return Object.assign(client, { emit });
  }

  /**
   * Sends `packet` to `client` as JSON, returning whether it was sent. A
   * packet `JSON.stringify` cannot write — a circular value, a `BigInt`, or a
   * client payload nested deep enough to overflow its recursion (`JSON.parse`
   * accepts any depth) — is logged and not sent, as `@nestjs/platform-ws`
   * does: thrown from inside an rxjs subscriber, the error would be rethrown
   * asynchronously and end the process.
   */
  private sendPacket(
    client: WebSocketClient<customWebsocketDataType>,
    packet: LogValue,
    /** Throw what `JSON.stringify` threw, rather than log it and answer `false`. */
    rethrow = false,
  ): boolean {
    let json: string;
    try {
      json = JSON.stringify(packet);
    } catch (error) {
      if (rethrow) {
        throw error;
      }
      wsLogger.error(error);
      return false;
    }
    const status = client.send(json);
    // `0`: Bun dropped it, at its `backpressureLimit` (or on a closed socket).
    if (status === 0 && client.readyState === OPEN_STATE) {
      this.disconnectOverLimit(
        client,
        `Closing a client whose reply Bun dropped at its "backpressureLimit" (${bufferedAmount(client)} bytes queued for it)`,
      );
    }
    if (this.ensureSendBufferWithinLimit(client)) {
      this.updatePaused(client);
    }
    return true;
  }

  /**
   * Caps what may be queued for one client, as platform-ws 12.2.0's method of
   * the same name: not reading from a client keeps it from asking for more,
   * but replies already on their way (an Observable's values, what exception
   * filters send) still queue up. Returns `false` once the client has been
   * disconnected for exceeding {@link maxSendBufferSize}.
   */
  protected ensureSendBufferWithinLimit(
    client: WebSocketClient<customWebsocketDataType>,
  ): boolean {
    const queued = bufferedAmount(client);
    if (!this.maxSendBufferSize || !(queued > this.maxSendBufferSize)) {
      return true;
    }
    this.disconnectOverLimit(
      client,
      `Closing a client with ${queued} bytes queued for it, more than "maxSendBufferSize" (${this.maxSendBufferSize})`,
    );
    return false;
  }

  /**
   * Disconnects a client that is not reading what it is sent, with a
   * warning, once: a client already closing is left to close. Does nothing
   * with `maxSendBufferSize: 0`.
   */
  private disconnectOverLimit(
    client: WebSocketClient<customWebsocketDataType>,
    message: string,
  ): void {
    if (!this.maxSendBufferSize || client.readyState !== OPEN_STATE) {
      return;
    }
    wsLogger.warn(message);
    const socket: FlowControlledSocket = client;
    if (isFunction(socket.terminate)) {
      socket.terminate();
    } else {
      socket.close?.();
    }
  }

  /**
   * Pauses reading from `client` while any of its bindings has messages
   * waiting for a slot or more than 1 MB is queued for it, and resumes it
   * once neither holds, as platform-ws 12.2.0 does. A no-op where Bun's
   * socket has no `pause`/`resume`: there the messages waiting for a slot
   * are capped at `maxSendBufferSize` bytes instead (`bindMessageHandlers`).
   */
  private updatePaused(client: WebSocketClient<customWebsocketDataType>): void {
    const socket: FlowControlledSocket = client;
    if (!canPause(socket)) {
      return;
    }
    const flows = this._flows.get(client);
    const shouldPause =
      socket.readyState === OPEN_STATE &&
      ((flows?.some((flow) => flow.head !== undefined) ?? false) ||
        bufferedAmount(socket) > SEND_BUFFER_HIGH_WATER_MARK);
    if (shouldPause === this._paused.has(client)) {
      return;
    }
    if (shouldPause) {
      this._paused.add(client);
      socket.pause();
    } else {
      this._paused.delete(client);
      socket.resume();
    }
  }

  /**
   * Starts the waiting messages of `flow` while it has free slots, in
   * arrival order. A loop, not recursion: a message may settle
   * synchronously, and how many wait is up to the client.
   *
   * Pausing a client stops further reads only: the messages of a read Bun
   * has already made are still handed over, and handled here up to the
   * bound, as `ws` emits those of a read platform-ws has paused.
   */
  private drainMessages(
    client: WebSocketClient<customWebsocketDataType>,
    flow: ClientFlow,
  ): void {
    if (flow.draining) {
      return;
    }
    flow.draining = true;
    while (
      flow.head &&
      flow.active < this.maxConcurrentMessages &&
      !flow.closed
    ) {
      const { data, size } = flow.head;
      flow.waitingBytes -= size;
      flow.head = flow.head.next;
      if (!flow.head) {
        flow.tail = undefined;
      }
      flow.active += 1;
      this.startMessage(client, flow, data);
    }
    flow.draining = false;
    this.updatePaused(client);
  }

  /** Handles one message of `flow`, freeing its slot once its handler results settle. */
  private startMessage(
    client: WebSocketClient<customWebsocketDataType>,
    flow: ClientFlow,
    data: WsFrameData,
  ): void {
    // One for the dispatch itself, so a result settling during it cannot
    // free the slot before every handler has been started.
    let pending = 1;
    const settle = () => {
      pending -= 1;
      if (pending === 0) {
        flow.active -= 1;
        this.drainMessages(client, flow);
      }
    };
    const scope: MessageScope = {
      subscriptions: flow.subscriptions,
      track: () => {
        pending += 1;
        let settled = false;
        return () => {
          if (!settled) {
            settled = true;
            settle();
          }
        };
      },
    };
    try {
      flow.handle(data, scope);
    } finally {
      settle();
    }
  }

  create(
    port: number,
    options?: BunWebSocketGatewayOptions<customWebsocketDataType>,
  ): BunWebSocketServerType<customWebsocketDataType> | undefined {
    // Register the upgrade route at the gateway's path + namespace (default
    // "/"). A connection whose path matches no gateway matches no ws route, so
    // the upgrade is refused with a 404 — handled cleanly at the HTTP layer
    // rather than by opening then closing the socket. Pass `"/*"` to accept
    // every path.
    const route = gatewayRoute(options?.path, options?.namespace);
    // `router.ws()` registers on the router's `BunWebSocket`: kept, so the
    // route is unregistered from that same one.
    const owner: GatewayRoute<customWebsocketDataType>["owner"] =
      this.router.getBunWebsocket() ?? this;
    this.router.ws(route, this.wsHandler);
    const server = this.getOrCreateWebsocketServer(port);
    this._gatewayRoutes.push({ server, route, owner });

    if (server && server !== this.getServer()) {
      this._dedicatedServers.add(server);
    }

    // NestJS creates a server with the gateway's options minus `namespace`,
    // then calls `create()` again with the namespace. Only the first names the
    // server's own route, which a later gateway reusing that server (NestJS
    // skips `create()` for it) must be bound to.
    const namespace = options?.namespace;
    const ownPort = Number(port) > 0 ? Number(port) : 0;
    if (!(isString(namespace) && namespace.length > 0)) {
      this._serverRoutes.push({
        server,
        route,
        port: ownPort,
        wired: wiredServer(),
      });
    }

    this._pendingConnectRoute = route;
    this._pendingConnectPort = ownPort;
    gatewayCreated(this.router, this._pendingConnectPort, route);
    return server;
  }

  bindClientConnect(
    server: BunWebSocketServerType<customWebsocketDataType> | undefined,
    /**
     * Called for each connection to this gateway's route and port, with the client and
     * the server it arrived on (`undefined` only when the adapter has no server
     * at all). The client's `emit` is installed by then, so it may be treated
     * as a {@link BunNestWebSocketClient}; the parameter is declared as the
     * wider `WebSocketClient` because TypeScript checks a callback parameter
     * strictly, so a narrower one would reject every subclass override that
     * declares `WebSocketClient` (as NestJS custom adapters commonly do).
     */
    callback: (
      client: WebSocketClient<customWebsocketDataType>,
      server: BunWebSocketServerType<customWebsocketDataType> | undefined,
    ) => void,
  ) {
    // The route of *this* gateway: the one its `create()` call just named, or
    // — when NestJS reused an existing server and skipped `create()` — the
    // route that server was created for. Never a previous gateway's namespace.
    const reused = this.reusedServer();
    const route =
      this._pendingConnectRoute ??
      reused?.route ??
      this.routeForServer(server) ??
      "/";
    this._pendingConnectRoute = undefined;
    // Likewise its port: the one `create()` was given, else the server's.
    const port =
      this._pendingConnectPort ?? reused?.port ?? this.portForServer(server);
    this._pendingConnectPort = undefined;

    const listener = (client: WebSocketClient<customWebsocketDataType>) => {
      // A client of another path or another server is not this gateway's:
      // NestJS binds its message and disconnect hooks from this callback, so
      // skipping it skips them all.
      if (
        !this.connectionMatchesRoute(client, route) ||
        !this.connectionMatchesPort(client, port)
      ) {
        return;
      }
      callback(this.installEmit(client), server || this.getServer());
    };
    this.on("connect", listener);
    this._bindings.push({ server, listener });
  }

  /**
   * What `create()` made for the server that the gateway NestJS is wiring
   * shares. Several of them can be one `Bun.serve`, so its handle does not say.
   */
  private reusedServer(): ServerRoute<customWebsocketDataType> | undefined {
    const wired = wiredServer();
    return wired === undefined
      ? undefined
      : this._serverRoutes.findLast((entry) => entry.wired === wired);
  }

  /**
   * The route the most recent server-creating `create()` registered for
   * `server`, for a caller that is not NestJS, as far as the handle says it.
   */
  private routeForServer(
    server: BunWebSocketServerType<customWebsocketDataType> | undefined,
  ): string | undefined {
    const routes = this._serverRoutes
      .filter((entry) => this.isSameServer(entry.server, server))
      .map((entry) => entry.route);
    if (routes.length === 0) {
      return undefined;
    }
    // One port serving several `path`s hands every gateway the same server
    // handle, so a reusing gateway cannot say which path it shares. The
    // default path is the common case; otherwise the latest wins.
    return new Set(routes).size > 1 && routes.includes("/")
      ? "/"
      : routes.at(-1);
  }

  bindClientDisconnect(
    client: WebSocketClient<customWebsocketDataType>,
    /**
     * Called once, when `client` disconnects, with the close code and reason
     * — the arguments `@nestjs/platform-ws` passes on (`ws`'s `close` event).
     * Nest 12 hands the first to the gateway's `handleDisconnect(client,
     * reason)`, so a gateway sees the close code there, as on platform-ws;
     * Nest 11 passes nothing.
     */
    callback: (code: number, reason: string) => void,
  ) {
    // `disconnect` is a shared event; only react to *this* client's disconnect
    // (NestJS binds the hook per connection), then detach to avoid leaking a
    // listener per connection.
    const onDisconnect = (
      sentWsClient: WebSocketClient<customWebsocketDataType>,
      code: number,
      reason: string,
    ) => {
      if (sentWsClient && sentWsClient !== client) {
        return;
      }
      callback(code, reason);
      this.off("disconnect", onDisconnect);
    };
    this.on("disconnect", onDisconnect);
  }

  /** An `EVENT` packet, or a `BINARY_EVENT` when any argument is binary. */
  private eventPacket<TEvent extends string, TArgs extends unknown[]>(
    namespace: string,
    event: TEvent,
    args: TArgs,
  ): MessageEventType<TEvent, TArgs> | OutgoingBinaryEvent<TEvent, TArgs> {
    const { binary, encoded } = encodeArgs(args);
    // Which of the two depends on the values, not their types: a binary
    // argument's slot holds its base64 string either way.
    return binary.length > 0
      ? {
          type: MessageEventTypes.BINARY_EVENT,
          namespace,
          data: [event, ...encoded],
          binary,
        }
      : {
          type: MessageEventTypes.EVENT,
          namespace,
          data: [event, ...args],
        };
  }

  /** An `ACK` packet, or a `BINARY_ACK` when any argument is binary. */
  private ackPacket<TArgs extends unknown[]>(
    namespace: string,
    id: JsonValue,
    args: TArgs,
  ): OutgoingAck<TArgs> | OutgoingBinaryAck<TArgs> {
    const { binary, encoded } = encodeArgs(args);
    return binary.length > 0
      ? {
          type: MessageEventTypes.BINARY_ACK,
          id,
          namespace,
          data: encoded,
          binary,
        }
      : {
          type: MessageEventTypes.ACK,
          id,
          namespace,
          data: args,
        };
  }

  /**
   * Sends whatever a gateway handler emitted back to the client, as
   * `@nestjs/platform-socket.io`'s `IoAdapter` does: `undefined`/`null` is
   * dropped; a {@link WsResponse} (a truthy `event`) is re-encoded as an
   * `EVENT` packet (a `BINARY_EVENT` when `data` is binary); any other value
   * is passed to `autoAck` — which the caller supplies only when the packet
   * asked for an ack and the handler does not handle it manually — and
   * otherwise ignored.
   */
  private sendHandlerResponse(
    client: WebSocketClient<customWebsocketDataType>,
    namespace: string,
    response: WsValue,
    autoAck?: WsAckFunction,
  ) {
    if (isUndefined(response) || isNull(response)) {
      return;
    }

    // `IoAdapter` tests `response.event` for truthiness, so `{ event: "" }`
    // is an ack value rather than an event.
    const event = isObject(response)
      ? fieldOf(response, "event", readValue)
      : undefined;
    if (isObject(response) && event) {
      const data = fieldOf(response, "data", readValue);
      this.sendPacket(
        client,
        this.eventPacket(namespace, String(event), [data]),
      );
      return;
    }

    autoAck?.(response);
  }

  /** Encodes and sends an `ERROR` packet for a failed handler/parse. */
  private sendError(
    client: WebSocketClient<customWebsocketDataType>,
    namespace: string,
    error: Thrown,
  ) {
    const packet: MessageErrorType = {
      type: MessageEventTypes.ERROR,
      namespace,
      data: error instanceof Error ? error.message : String(error),
    };
    this.sendPacket(client, packet);
  }

  /**
   * Invokes one handler and streams its result back to the client. NestJS's
   * `WebSocketsController` pre-binds the connected socket as the handler's
   * first argument, so we pass the payload as the sole call argument. The
   * `transform` (supplied by NestJS) normalises any value/Promise/Observable
   * into an `Observable`; without it (the adapter used standalone) we still
   * handle Promises and Observables ourselves.
   *
   * `ack` is always passed to the handler (so `@Ack()` resolves to it), but
   * emissions auto-ack through it only when `handler.isAckHandledManually` is
   * falsy — NestJS sets it for a handler declaring `@Ack()`.
   *
   * `scope`, when given, is told when the result settles (completes or
   * errors), which frees the message's slot, and holds the subscription to it
   * until then, so a disconnect can end it.
   */
  private invokeHandler(
    handler: WsMessageHandler<string>,
    payload: LogValue,
    client: WebSocketClient<customWebsocketDataType>,
    namespace: string,
    transform?: WsResponseTransform,
    ack?: WsAckFunction,
    scope?: MessageScope,
  ) {
    const settle = scope?.track();
    const autoAck = handler.isAckHandledManually ? undefined : ack;
    const onNext = (response: WsValue) =>
      this.sendHandlerResponse(client, namespace, response, autoAck);
    // A result that errors is answered with an `ERROR` packet carrying its
    // message, with or without Nest. (Under Nest, which turns every handler
    // error into an `exception` event first, only an exception filter that
    // threw gets here; Nest's own adapters log that instead.)
    const onError = (error: Thrown) => {
      try {
        this.sendError(client, namespace, error);
      } finally {
        settle?.();
      }
    };
    const subscribe = (observable: Subscribable<WsValue>) => {
      let subscription: Unsubscribable | undefined;
      let ended = false;
      const end = () => {
        ended = true;
        if (subscription) {
          scope?.subscriptions.delete(subscription);
        }
        settle?.();
      };
      subscription = observable.subscribe({
        next: onNext,
        error: (error: Thrown) => {
          try {
            onError(error);
          } finally {
            end();
          }
        },
        complete: end,
      });
      if (!ended) {
        scope?.subscriptions.add(subscription);
      }
    };

    try {
      // Pass the payload as the call argument (NestJS pre-binds the socket as
      // arg 0 → `@ConnectedSocket`, so payload lands at arg 1 → `@MessageBody`);
      // an `ack` becomes the first function arg → `@Ack`.
      // Nest declares the handler's result `any`: whatever the gateway's
      // method answered.
      const result: LogValue = ack
        ? handler.callback(payload, ack)
        : handler.callback(payload);

      if (transform) {
        subscribe(transform(result));
        return;
      }

      if (hasMethods<PromiseLike<LogValue>>(result, ["then"])) {
        result.then((value) => {
          try {
            onNext(value);
          } finally {
            settle?.();
          }
        }, onError);
        return;
      }

      if (hasMethods<Subscribable<LogValue>>(result, ["subscribe"])) {
        subscribe(result);
        return;
      }

      onNext(result);
      settle?.();
    } catch (error) {
      onError(error);
    }
  }

  /**
   * Dispatches a decoded packet to every handler subscribed to `eventName`
   * (an `@SubscribeMessage(eventName)` method). Returns whether any handler
   * matched, so the caller can fall through to catch-all handlers otherwise.
   */
  private dispatchToHandlers(
    handlers: WsMessageHandler<string>[],
    eventName: string,
    payload: LogValue,
    client: WebSocketClient<customWebsocketDataType>,
    namespace: string,
    transform?: WsResponseTransform,
    ack?: WsAckFunction,
    scope?: MessageScope,
  ): boolean {
    const matched = handlers.filter((handler) => handler.message === eventName);
    matched.forEach((handler) => {
      this.invokeHandler(
        handler,
        payload,
        client,
        namespace,
        transform,
        ack,
        scope,
      );
    });
    return matched.length > 0;
  }

  bindMessageHandlers(
    client: WebSocketClient<customWebsocketDataType>,
    handlers: WsMessageHandler<string>[],
    transform?: WsResponseTransform,
  ) {
    this.installEmit(client);

    // Handles one frame of this client: decode, dispatch, reply. `scope`
    // tracks the handler results it starts, which hold the message's slot.
    const handle = (data: WsFrameData, scope: MessageScope) => {
      const wsClient = client;
      let namespace = "/";

      try {
        const parsed = parseJson(
          (Buffer.isBuffer(data) ? data : Buffer.from(data)).toString("utf-8"),
        );
        // A packet is an object; anything else has no `type`, and is no packet.
        const packet = isJsonObject(parsed) ? parsed : undefined;
        const type = packet?.type;
        const named = packet?.namespace;
        namespace = typeof named === "string" && named !== "" ? named : "/";
        const body = packet?.data;
        let handled = true;

        switch (type) {
          case MessageEventTypes.ACK:
          case MessageEventTypes.BINARY_ACK: {
            this.sendPacket(wsClient, packet);
            break;
          }

          case MessageEventTypes.EVENT:
          case MessageEventTypes.BINARY_EVENT: {
            const eventName = isArray(body) ? body[0] : undefined;
            if (isUndefined(eventName) || !Array.isArray(body)) {
              handled = false;
              break;
            }

            // A BINARY_EVENT's binary arguments are base64: decode each one
            // it marks back to the exact bytes, then map the arguments to a
            // payload as socket.io does.
            const args = body.slice(1);
            const eventData = argsToPayload(
              type === MessageEventTypes.EVENT
                ? args
                : decodeArgs(args, packet?.binary),
            );

            // socket.io-style event packets may carry an ack `id`; when present
            // expose an ack callback that replies with an ACK of the same id.
            // One callback per packet, shared by every matching handler and
            // the automatic ack, and — like socket.io's `Socket.ack(id)` —
            // it sends only on its first call.
            const ackId = packet?.id;
            let ackSent = false;
            const ack: WsAckFunction | undefined = isUndefined(ackId)
              ? undefined
              : (...ackData) => {
                  if (ackSent) {
                    return;
                  }
                  this.sendPacket(
                    wsClient,
                    this.ackPacket(namespace, ackId, ackData),
                  );
                  ackSent = true;
                };

            if (ack) {
              defineHidden(ack, ACK_ID, ackId);
            }

            this.dispatchToHandlers(
              handlers,
              String(eventName),
              eventData,
              wsClient,
              namespace,
              transform,
              ack,
              scope,
            );
            break;
          }

          case MessageEventTypes.CONNECT: {
            // A namespace-level connect packet — route to a gateway's
            // `@SubscribeMessage("connect")` handler if present.
            this.dispatchToHandlers(
              handlers,
              "connect",
              undefined,
              wsClient,
              namespace,
              transform,
              undefined,
              scope,
            );
            break;
          }

          case MessageEventTypes.DISCONNECT: {
            this.dispatchToHandlers(
              handlers,
              "disconnect",
              undefined,
              wsClient,
              namespace,
              transform,
              undefined,
              scope,
            );
            break;
          }

          case MessageEventTypes.ERROR: {
            this.dispatchToHandlers(
              handlers,
              "error",
              body,
              wsClient,
              namespace,
              transform,
              undefined,
              scope,
            );
            break;
          }

          default: {
            handled = false;
          }
        }

        if (handled) {
          return;
        }
      } catch (e) {
        // A malformed/unparseable packet — notify any "error" handler and the
        // client, then fall through to the catch-all handlers below.
        this.dispatchToHandlers(
          handlers,
          "error",
          readError(e),
          wsClient,
          namespace,
          transform,
          undefined,
          scope,
        );
        this.sendError(wsClient, namespace, e);
      }

      const handlersForEvent = handlers.filter(
        (handler) => !handler.message || handler.message === "events",
      );
      handlersForEvent.forEach((handler) => {
        this.invokeHandler(
          handler,
          data,
          wsClient,
          namespace,
          transform,
          undefined,
          scope,
        );
      });
    };

    // At most `maxConcurrentMessages` of this client's messages are handled
    // at once; the rest wait in a linked list, as platform-ws 12.2.0 does.
    const flow: ClientFlow = {
      active: 0,
      head: undefined,
      tail: undefined,
      waitingBytes: 0,
      draining: false,
      closed: false,
      subscriptions: new Set(),
      handle,
    };
    this._flows.set(client, [...(this._flows.get(client) ?? []), flow]);

    const messageHandler: BunWebsocketHandlerFor<
      "message",
      customWebsocketDataType
    > = (sender, data) => {
      // `message` is a shared event across all connections; only handle frames
      // from the exact client these handlers were bound to (NestJS binds
      // handlers per connection), so one client never runs another's handlers.
      if (sender && sender !== client) {
        return;
      }
      // What a client sent after the server began closing it (e.g. from
      // `handleConnection`) is dropped, as platform-ws 12.2.0 drops it; and
      // nothing more is read from a client over `maxSendBufferSize`. A client
      // with no numeric `readyState` (a stand-in, not Bun's socket) is read.
      const state: LogValue = client.readyState;
      if (
        (typeof state === "number" && state !== OPEN_STATE) ||
        !this.ensureSendBufferWithinLimit(client)
      ) {
        return;
      }
      // Where Bun cannot pause reading, a message that has to wait for a slot
      // counts toward a cap of `maxSendBufferSize` bytes, as what is queued
      // for the client does; where it can, reading pauses instead and the
      // waiting messages are only those of a read already made.
      const size =
        this.maxSendBufferSize > 0 &&
        (flow.head !== undefined ||
          flow.active >= this.maxConcurrentMessages) &&
        !canPause(client)
          ? waitingSize(data)
          : 0;
      if (size > 0 && flow.waitingBytes + size > this.maxSendBufferSize) {
        const waitingBytes = flow.waitingBytes + size;
        flow.head = undefined;
        flow.tail = undefined;
        flow.waitingBytes = 0;
        this.disconnectOverLimit(
          client,
          `Closing a client with ${waitingBytes} bytes of messages waiting for a slot, more than "maxSendBufferSize" (${this.maxSendBufferSize}), where Bun cannot pause reading from it`,
        );
        return;
      }
      flow.waitingBytes += size;
      const waiting: WaitingMessage = { data, size, next: undefined };
      if (flow.tail) {
        flow.tail.next = waiting;
      } else {
        flow.head = waiting;
      }
      flow.tail = waiting;
      this.drainMessages(client, flow);
    };

    this.on("message", messageHandler);
    // Detach this client's message handler when (and only when) it disconnects,
    // and remove the disconnect listener itself so nothing leaks per connection.
    // Its waiting messages are dropped and the handler results still running
    // are unsubscribed from, as platform-ws's `takeUntil(close$)` does.
    const onDisconnect = (
      disconnectedClient?: WebSocketClient<customWebsocketDataType>,
    ) => {
      if (disconnectedClient && disconnectedClient !== client) {
        return;
      }
      this.off("message", messageHandler);
      this.off("disconnect", onDisconnect);
      flow.closed = true;
      flow.head = undefined;
      flow.tail = undefined;
      flow.waitingBytes = 0;
      const subscriptions = [...flow.subscriptions];
      flow.subscriptions.clear();
      for (const subscription of subscriptions) {
        subscription.unsubscribe();
      }
      const remaining = (this._flows.get(client) ?? []).filter(
        (entry) => entry !== flow,
      );
      if (remaining.length > 0) {
        this._flows.set(client, remaining);
      } else {
        this._flows.delete(client);
      }
      this._paused.delete(client);
    };
    this.on("disconnect", onDisconnect);
  }

  /**
   * Closes the WebSocket side of `server` (default: {@link getServer}), as
   * `@nestjs/platform-ws` closes its `ws` server:
   *
   * - gateways bound to that server stop receiving connections;
   * - the upgrade routes `create()` registered for that server are
   *   unregistered (a pattern a gateway of another open server still uses
   *   stays), so a later upgrade request to one is not upgraded: it goes on
   *   to whatever else matches, or a 404;
   * - a server this adapter owns — a gateway port's, or its own under
   *   `newInstance: true` — is stopped, force-closing its connections;
   * - the HTTP adapter's shared server is **not** stopped (that is the HTTP
   *   adapter's job, e.g. on `app.close()`); instead the adapter closes the
   *   WebSocket connections it holds, with code `1001`.
   */
  close(server: BunWebSocketServerType<customWebsocketDataType> | undefined) {
    const target = server ?? this.getServer();

    this.removeGatewayRoutes((entry) =>
      this.isSameServer(entry.server, target),
    );

    this._bindings = this._bindings.filter((binding) => {
      if (!this.isSameServer(binding.server, target)) {
        return true;
      }
      this.off("connect", binding.listener);
      return false;
    });

    if (this.isSharedServer(target)) {
      for (const client of [...this._clients]) {
        this._clients.delete(client);
        if (this._encrypted?.has(client)) {
          this._encrypted.close(client, 1001, "Server closing");
        } else {
          client.close(1001, "Server closing");
        }
      }
      return this;
    }

    if (!target) {
      return this;
    }

    try {
      // Not awaited: `close()` returns the adapter synchronously. The promise
      // reports the force-closed connections finishing, and resolves on a
      // server already stopped too.
      void target.stop(true);
    } catch {
      // Already stopped.
    }

    if (
      this._dedicatedServers.has(target) ||
      (this._ownsServer && target === this.getServer())
    ) {
      this._dedicatedServers.delete(target);
      // Drops it from the base class's port cache (it is known to be cached,
      // so this never binds a new server).
      this.killServer(target);
    }

    return this;
  }

  /**
   * Unregisters the gateway routes `matches` selects, then each pattern no
   * remaining entry still needs. Only this adapter's handler is removed,
   * never another handler registered on the same pattern.
   */
  private removeGatewayRoutes(
    matches: (entry: GatewayRoute<customWebsocketDataType>) => boolean,
  ) {
    const removed: GatewayRoute<customWebsocketDataType>[] = [];
    this._gatewayRoutes = this._gatewayRoutes.filter((entry) => {
      if (!matches(entry)) {
        return true;
      }
      removed.push(entry);
      return false;
    });

    for (const entry of removed) {
      const stillUsed = this._gatewayRoutes.some(
        (kept) => kept.owner === entry.owner && kept.route === entry.route,
      );
      if (!stillUsed) {
        // `false` for a pattern an earlier entry already unregistered.
        entry.owner.removeRouteHandler(entry.route, this.wsHandler);
      }
    }
  }

  /**
   * Lifecycle hook invoked by NestJS's `SocketModule` during shutdown (after
   * `close()`), mirroring `AbstractWsAdapter.dispose()`. It unregisters every
   * gateway route still registered, as `@nestjs/platform-ws` removes its
   * `upgrade` listener (Nest 12.0.2, 9847b5443), so a server that outlives
   * the application — one the adapter does not own, or the HTTP adapter's
   * listening again — no longer upgrades to a gateway that is gone. NestJS
   * calls `close()` only for a server `create()` returned, so a gateway
   * created before the shared server listened is unregistered here. Open
   * sockets and servers are `close()`'s.
   */
  dispose() {
    this.removeGatewayRoutes(() => true);
  }
}

/**
 * Turns the adapter's accepted option shapes into {@link BunWebSocket}'s.
 * Fields in `localOptions` (or the normal shape) win; `router` defaults to
 * `httpAdapter.instance`, and the server comes from — in order — `newInstance:
 * true` + `listen`, `newInstance: false` + `getServer`, or `httpAdapter`.
 */
function resolveAdapterOptions<
  customWebsocketDataType extends object | undefined,
  routesType extends string,
>(
  options: BunWebSocketAdapterOptions<customWebsocketDataType, routesType>,
): BunWebSocketOptions<customWebsocketDataType> {
  const httpAdapter = options.httpAdapter;
  const local = "newInstance" in options ? options : options.localOptions;
  const router = local?.router ?? httpAdapter?.instance;
  const wsOptions = local?.wsOptions;
  // Both forwarded as given: `BunWebSocket` resolves them (`onUpgrade` wins,
  // with a warning, when both are set).
  const onUpgrade = local?.onUpgrade;
  const customDataToWsClientFn = local?.customDataToWsClientFn;

  if (local?.newInstance === true) {
    return {
      newInstance: true,
      listen: local.listen,
      // Every other `BunWebSocketCreateServerOptions` field is forwarded by
      // name: one left out here is silently ignored.
      responseTimeout: local.responseTimeout,
      serverOptions: local.serverOptions,
      request: local.request,
      response: local.response,
      bunRequestOpts: local.bunRequestOpts,
      wsOptions,
      // When no router is supplied, fall back to the HTTP adapter's router so
      // a NestJS-driven `newInstance` adapter can still register its upgrade
      // routes (and reach the app's middleware).
      router,
      onUpgrade,
      customDataToWsClientFn,
    } satisfies BunWebSocketCreateServerOptions<
      customWebsocketDataType,
      routesType
    >;
  }

  if (local?.newInstance === false && isFunction(local.getServer)) {
    return {
      newInstance: false,
      getServer: local.getServer,
      wsOptions,
      router,
      onUpgrade,
      customDataToWsClientFn,
    } satisfies BunWebSocketNormalOptions<customWebsocketDataType>;
  }

  if (httpAdapter) {
    return {
      newInstance: false,
      getServer: () => httpAdapter.getBunServer(),
      wsOptions,
      router,
      onUpgrade,
      customDataToWsClientFn,
    } satisfies BunWebSocketNormalOptions<customWebsocketDataType>;
  }

  throw new Error(
    "BunWebSocketAdapter needs a server: pass `httpAdapter`, `{ newInstance: false, getServer }`, or `{ newInstance: true, listen: { port } }`.",
  );
}

export class BunNestWebsocketAdapter<
  customWebsocketDataType extends object | undefined = object | undefined,
  routesType extends string = never,
> extends BunWebSocketAdapter<customWebsocketDataType, routesType> {}

export type {
  BunWebsocketHandlerFor,
  BunWebSocketOptions,
  BunWebSocketServerType,
  WebSocketClient,
  WebSocketClientData,
} from "@bunnery/common";
