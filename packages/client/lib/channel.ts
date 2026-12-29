/**
 * `@bunnery/client/channel`: the typed WebSocket channel client.
 *
 * ```ts
 * import { channel } from "@bunnery/client/channel";
 * import { chat } from "../shared/chat.contract"; // channelContract({ … }), browser-safe
 *
 * const room = channel(api, chat, { params: { room: "lobby" } });
 * room.send("say", { text: "hi" });                       // typed by chat.spec.receives.say
 * const said = await room.request("say", { text: "hi" }); // typed by sends[replies.say]
 * const off = room.on("said", (m) => console.log(m.by, m.text));
 * for await (const m of room.messages("someoneTyping")) …  // ends on close()
 * room.close();
 * ```
 *
 * - **Types**: a `channelContract()` result is inferred (the
 *   client sends each message's wire input, `WireInput`, and receives it
 *   after JSON, `Jsonify`); a generated descriptor (`bun-client generate
 *   --asyncapi`, `channels["/rooms/:room"]`) carries the generated
 *   `Channels` entry, the same shape.
 * - **One socket per URL**: a second `channel()` on the same URL
 *   shares the first one's socket and its transport options (reconnection,
 *   heartbeat, ping, offline buffer, codec), refcounted; it closes when the
 *   last handle does.
 * - **Requests**: `request(type, data)` stamps the envelope's id
 *   field with a counter per socket and resolves with the reply type's frame
 *   carrying the same id; an error frame with that id rejects with
 *   {@link ChannelError}. Default timeout: the client's `timeout` (30 s). A
 *   drop rejects every waiting request with {@link DisconnectedError},
 *   unless the call set `retry: true` (it is sent again after the reconnect).
 * - **Validation**: a send through the contract's sender guard
 *   (before anything is written; a failure throws `ValidationError`), a
 *   received frame through its receiver guard (a failure warns and delivers;
 *   `"drop"` discards it and fires `$invalid`; `"throw"` rejects a waiting
 *   request), on in development and off in production, BYO per message
 *   type. The checks load lazily (`./channelChecks`); a send made before they
 *   loaded (or checked by an asynchronous schema) is checked in order once
 *   they have, and its failure, which can no longer throw to the caller,
 *   reaches `on("$error")`. The error frame is always checked for its fixed
 *   shape.
 * - **Reconnection**: 500 ms doubling to 30 s, half-jittered, the count
 *   reset once a socket stays open 60 s; never after a close code in
 *   `fatalCloseCodes` (1007, 1008, 4400–4499). A declared heartbeat arms a
 *   watchdog (2 × its interval + 5 s of silence closes with 4000 and
 *   reconnects); a declared ping is sent after `intervalMs` of silence.
 *   `resubscribe(room)` runs after every open, before the offline buffer
 *   (100 messages by default) is flushed in order.
 * - **Backpressure**: `bufferedAmount`, and `sendWhenReady()`, which
 *   waits (an animation frame at a time, 16 ms outside a browser) until the
 *   socket's buffer is under `highWaterMark` (1 MiB).
 * - **Encrypted channels** (`encrypted: true` in the contract): the
 *   `encryptor` option opens the socket ({@link ChannelEncryptor}), and every
 *   message is encrypted on its way out and opened on its way in. What waits
 *   here (the offline buffer, the requests to send again) is plain, and is
 *   encrypted for the connection it goes out on. Without an encryptor,
 *   `channel()` throws: nothing is ever sent in plain text instead.
 * - **Codecs**: `"bun-common"` (the default), `"bun-nest"` (a
 *   @bunnery/nest gateway: `request()` resolves with the gateway's ack, typed by
 *   its `@ValidateMessage` `ack` schema), or a custom `{ encode, decode }`.
 *
 * Browser-safe; it imports nothing of the `.` entry's client (it reads the
 * client's configuration through the client object, as `./sse` does), so an
 * HTTP-only bundle carries none of it.
 */
import type {
  ChannelContract,
  ChannelErrorFrame,
  ChannelMessage,
  ChannelSpec,
  JsonObject,
  JsonValue,
  StandardSchemaV1,
  WireInput,
} from "@bunnery/contract";
import { ConfigError } from "@bunnery/contract/lib/errors";
import type { ChannelChecks, Verdict } from "./channelChecks";
import type { Jsonify } from "./jsonify";
import type {
  Carried,
  ClientConfig,
  FailureMode,
  JsonInput,
  PartValidation,
} from "./types";
import type { ChannelFailureCode } from "./errors";
import {
  ChannelClosedError,
  ChannelError,
  ClientError,
  CODES,
  DisconnectedError,
  FRAME_CODES,
  readCause,
  readIssues,
  RequestTimeoutError,
  ValidationError,
} from "./errors";
import { isJsonObject } from "./json";

export {
  ChannelClosedError,
  ChannelError,
  DisconnectedError,
  RequestTimeoutError,
} from "./errors";

/* ------------------------------------------------------------------------ */
/* Types                                                                     */
/* ------------------------------------------------------------------------ */

/**
 * One channel's types, the generated `Channels` map's entry shape (and what
 * a `channelContract()` spec is read as, {@link ChannelEntryOf}). The sides
 * keep the server's names: the client sends what the server `receives` and
 * receives what it `sends`.
 */
export interface ChannelEntry {
  /** The path params, as the URL takes them. */
  params?: object;
  /** The upgrade's query, when the channel declares one. */
  query?: object;
  /** Client → server: each message type to its data's wire type; `undefined` for a message with no data. */
  receives: object;
  /** Server → client: each message type to its data's wire type (the client sees it after JSON). */
  sends: object;
  /** A received type to the sent type answering it, where one does. */
  replies?: object;
}

/** A message map's entry as the wire carries it: the schema's `WireInput`, `undefined` for `null`. */
type DataOf<D> = D extends StandardSchemaV1 ? WireInput<D> : undefined;

/** A message map's types. */
type MessagesOf<M> = { -readonly [T in keyof M]: DataOf<M[T]> };

/** A path param's name, up to the first character a name does not take. */
type NameOf<S extends string> =
  S extends `${infer N}${"." | "-" | "{" | "}" | "(" | "?"}${string}`
    ? NameOf<N>
    : S;

/** The params of a path literal (`/rooms/:room` gives `{ room: string }`; `*rest` a `string[]`). */
type PathParamsOf<P extends string> =
  P extends `${string}/${infer Segment}/${infer Rest}`
    ? PathParamsOf<`/${Segment}`> & PathParamsOf<`/${Rest}`>
    : P extends `${string}/:${infer Name}`
      ? { [K in NameOf<Name>]: string }
      : P extends `${string}/*${infer Name}`
        ? { [K in NameOf<Name>]: string[] }
        : Record<never, never>;

/** Flattens an intersection. */
type Simplify<T> = { [K in keyof T]: T[K] } & {};

/** A declared upgrade part's wire input, else `F`. */
type RequestPart<S, P extends string, F> = S extends {
  readonly request: { readonly [K in P]: infer X extends StandardSchemaV1 };
}
  ? WireInput<X>
  : F;

/**
 * A `channelContract()` spec read as a {@link ChannelEntry}: each message's
 * `WireInput` (`undefined` for a `null` one), the params from the upgrade's
 * `params` schema or else the path literal, the query when one is declared,
 * and the replies.
 */
export type ChannelEntryOf<S extends ChannelSpec> = Simplify<
  {
    params: RequestPart<S, "params", Simplify<PathParamsOf<S["path"]>>>;
    receives: MessagesOf<S["receives"]>;
    sends: MessagesOf<S["sends"]>;
    replies: S extends { readonly replies: infer R }
      ? { -readonly [K in keyof R]: R[K] }
      : Record<never, never>;
  } & (S extends { readonly request: { readonly query: StandardSchemaV1 } }
    ? { query: RequestPart<S, "query", never> }
    : Record<never, never>)
>;

/**
 * A generated channel's runtime facts (`bun-client generate --asyncapi`
 * writes one per channel, `channels["/rooms/:room"]`), typed by its
 * `Channels` entry: what {@link channel} takes in place of a contract.
 */
export interface ChannelDescriptor<E extends ChannelEntry = ChannelEntry> {
  /** The route path the channel is served on. */
  readonly path: string;
  /** The envelope's correlation field. Default `"id"`. */
  readonly idField?: string;
  /** A received type to the sent type answering it. Default: none. */
  readonly replies?: Readonly<Record<string, string>>;
  /** The subprotocol the upgrade answers with, offered on connect. Default: none. */
  readonly subprotocol?: string;
  /**
   * The envelope the server speaks, used when `channel()`'s options name
   * none: `"bun-nest"` for a document `gatewayAsyncApi()` wrote. Default
   * `"bun-common"`.
   */
  readonly codec?: "bun-common" | "bun-nest";
  /** Whether every message is encrypted: `channel()` then needs an `encryptor`. Default `false`. */
  readonly encrypted?: boolean;
  /** The entry's type, carried for inference only (never set). */
  readonly "~entry"?: E;
}

/** A generated `channels` object's type: a {@link ChannelDescriptor} per `Channels` entry. */
export type ChannelDescriptors<C> = {
  readonly [K in keyof C]: ChannelDescriptor<C[K] & ChannelEntry>;
};

/** The keys of `T` whose property is required. */
type RequiredKeys<T> = {
  [K in keyof T]-?: Record<never, never> extends Pick<T, K> ? never : K;
}[keyof T];

/** `{ [K]: T }`: required when `T` has a required key, else optional (`Record<string, never>` for none). */
type Part<K extends string, T> = [keyof T] extends [never]
  ? { [P in K]?: Record<string, never> }
  : [RequiredKeys<T>] extends [never]
    ? { [P in K]?: T }
    : { [P in K]: T };

/** The URL's typed parts for entry `E`. */
type UrlParts<E> = Part<
  "params",
  E extends { params: infer P } ? P : Record<never, never>
> &
  (E extends { query: infer Q } ? Part<"query", Q> : { query?: object });

/** `channel()`'s options: the URL's parts and the channel's own. */
type ChannelOpenOptions<E extends ChannelEntry> = UrlParts<E> &
  ChannelOptions<E>;

/** `channel()`'s trailing argument for a contract: {@link OpenArgs}, with the encryptor required for an encrypted channel. */
type ContractArgs<S extends ChannelSpec> = S extends {
  readonly encrypted: true;
}
  ? [
      options: ChannelOpenOptions<ChannelEntryOf<S>> & {
        encryptor: ChannelEncryptor;
      },
    ]
  : OpenArgs<ChannelEntryOf<S>>;

/** `channel()`'s trailing argument: required when a URL part is. */
type OpenArgs<E extends ChannelEntry> = [RequiredKeys<UrlParts<E>>] extends [
  never,
]
  ? [options?: ChannelOpenOptions<E>]
  : [options: ChannelOpenOptions<E>];

/** What a channel's own validation level takes: per direction, per message type. */
export interface ChannelValidationConfig {
  /**
   * What the client sends: `true` runs the built-in schemas, `false` turns
   * every check off (BYO included), or one entry per message type. Default:
   * the client's `validate.request`, else on in development, off in
   * production.
   */
  send?: boolean | { readonly [type: string]: PartValidation };
  /**
   * What the client receives (pushes and replies), as `send` does. Default:
   * the client's `validate.response`, else on in development, off in
   * production.
   */
  receive?: boolean | { readonly [type: string]: PartValidation };
  /**
   * What a failure does: a send `"throw"`s (before anything is written),
   * `"warn"`s and sends, or calls a hook; a received frame `"warn"`s and is
   * delivered, is dropped (`"drop"`, firing `$invalid`), `"throw"`s (a
   * waiting request rejects; a push is dropped and reaches `$error`), or
   * calls a hook. Default: `{ send: "throw", receive: "warn" }`, or the
   * client's `onFailure.request` / `.response`.
   */
  onFailure?:
    | FailureMode
    | {
        /** For a message sent. Default: `"throw"`. */
        send?: FailureMode;
        /** For a frame received. Default: `"warn"`. */
        receive?: FailureMode | "drop";
      };
}

/**
 * A codec: how a message is written and how a frame is read.
 * `"bun-common"` (the default) is `defineChannel`'s envelope, `{ type,
 * <idField>?, data }` as JSON, its error frame `{ type: "error", id?, code,
 * status, issues?, detail? }`. `"bun-nest"` is @bunnery/nest's socket.io-style
 * packets (`BunWebSocketAdapter`'s `MessageEventTypes`): a message is an
 * `EVENT` `{ type: 2, namespace: "/", id?, data: [type, data] }` (a
 * `BINARY_EVENT`, its data base64, when the data is bytes), a request's
 * reply the `ACK` `{ type: 3, id, data: [ack] }` the gateway answers it
 * with.
 */
export interface ChannelCodec {
  /** Writes one message (its `id` set on a request) for `WebSocket.send`. */
  encode: (
    message: ChannelMessage<string, SentData>,
    envelope: { readonly idField: string },
  ) => Payload;
  /**
   * Reads one frame: a message, an error frame (`type: "error"` with a
   * `code`), or `undefined` to ignore it. A throw is logged and the frame
   * ignored.
   */
  decode: (
    data: string | ArrayBuffer,
    envelope: { readonly idField: string },
  ) => ChannelMessage<string, ReceivedData> | CodecErrorFrame | undefined;
}

/** A message's data as the client hands it to a codec: what the app sent, JSON (with `Date`s and `undefined` members, as `JSON.stringify` writes them) or bytes. */
export type SentData = JsonInput | ArrayBuffer | ArrayBufferView;

/** A message's data as a codec reads it from a frame: JSON, bytes, or a list of either (a @bunnery/nest event's several arguments). */
export type ReceivedData =
  | JsonValue
  | ArrayBuffer
  | ArrayBufferView
  | readonly (JsonValue | ArrayBufferView)[];

/**
 * An error frame a codec returns: the contract's {@link ChannelErrorFrame},
 * its `code` widened by `"EXCEPTION"` (what the `"bun-nest"` codec makes of a
 * failed handler's `exception` frame).
 */
export type CodecErrorFrame = Omit<ChannelErrorFrame, "code"> & {
  /** What failed. */
  code: ChannelFailureCode;
};

/**
 * A generated channel's runtime schemas: the zod module's `channelSchemas`
 * entry for its path (`bun-client generate --asyncapi … --zod`), which the
 * channel reads through the client's `schemas` source. Each message type's
 * data schema; `null` for a message with no data.
 */
export interface ChannelSchemas {
  /** Client → server messages. */
  readonly receives?: { readonly [type: string]: StandardSchemaV1 | null };
  /** Server → client messages. */
  readonly sends?: { readonly [type: string]: StandardSchemaV1 | null };
}

/** What `WebSocket.send` takes: what a codec encodes a message to. */
type Payload = Parameters<WebSocket["send"]>[0];

/** A close code, or an inclusive range of them. */
type CloseCodes = readonly (number | readonly [from: number, to: number])[];

/** The part of a `WebSocket` a connection uses. A listener's parameter is `never` here, so that a `WebSocket` is one. */
interface Socket {
  /** `WebSocket.readyState`. */
  readonly readyState: number;
  /** `WebSocket.bufferedAmount`. */
  readonly bufferedAmount: number;
  /** `WebSocket.send`. */
  readonly send: (data: Payload) => void;
  /** `WebSocket.close`. */
  readonly close: (code?: number, reason?: string) => void;
  /** Called once it is open. */
  onopen: ((event: never) => void) | null;
  /** Called with each message. */
  onmessage: ((event: never) => void) | null;
  /** Called at the end. */
  onclose: ((event: never) => void) | null;
}

/** The client's half of an encrypted channel: what `createEncryptor()` of `@bunnery/encryption` returns. */
export interface ChannelEncryptor {
  /** Loads what opens an encrypted connection, a socket whose messages are encrypted on the way. Called by `channel()`, never by an app. */
  readonly "~channel": () => Promise<
    (url: string, protocols: readonly string[]) => Socket
  >;
}

/** {@link channel}'s own options. */
export interface ChannelOptions<E extends ChannelEntry = ChannelEntry> {
  /**
   * Reconnection after a drop, exponential and half-jittered; `false` never
   * reconnects (any close then ends the channel). Default: `{ initialMs:
   * 500, maxMs: 30_000, stableAfterMs: 60_000 }`.
   */
  reconnect?:
    | {
        /** The first delay's ceiling, ms. Default `500`. */
        initialMs?: number;
        /** The largest delay, ms. Default `30_000`. */
        maxMs?: number;
        /** How long a socket stays open before the count starts over, ms. Default `60_000`. */
        stableAfterMs?: number;
      }
    | false;
  /**
   * Close codes the client never reconnects after (each a code or an
   * inclusive `[from, to]` range): the channel ends with
   * {@link ChannelClosedError}. Default: `1007` (@bunnery/common's
   * `closeOnInvalid`), `1008` (policy) and `4400`–`4499`.
   */
  fatalCloseCodes?: CloseCodes;
  /**
   * The server's heartbeat: a message it sends every `intervalMs`. Silence
   * of `2 × intervalMs + slackMs` (any frame counts) closes the socket with
   * `4000` and reconnects. Default: none (a @bunnery/common channel sends none).
   */
  heartbeat?: {
    /** The heartbeat's message type. */
    type: keyof E["sends"] & string;
    /** The server's interval, ms. */
    intervalMs: number;
    /** Extra silence allowed, ms. Default `5_000`. */
    slackMs?: number;
  };
  /**
   * A ping the client sends after `intervalMs` without a frame (a message
   * with no data). Default: none.
   */
  ping?: {
    /** The ping's message type. */
    type: keyof E["receives"] & string;
    /** Silence before a ping, ms. */
    intervalMs: number;
  };
  /**
   * Messages sent while disconnected: buffered (at most `buffer`) and
   * flushed in order on open, a send over the limit throwing
   * {@link ChannelClosedError}; `"fail"` throws at once. Default:
   * `{ buffer: 100 }`.
   */
  offline?: { buffer: number } | "fail";
  /**
   * Runs after every open (the first included), before the offline buffer
   * flushes: where the app re-sends its own `subscribe` messages and resume
   * cursor. Messages it sends go out at once. A throw is logged.
   * Default: none.
   */
  resubscribe?: (room: ChannelClient<E>) => void | Promise<void>;
  /**
   * The envelope: `"bun-common"` (a `defineChannel` channel), `"bun-nest"`
   * (a @bunnery/nest gateway: socket.io-style packets, a request answered by the
   * gateway's ack), or a custom {@link ChannelCodec}. Default: a generated
   * descriptor's `codec`, else `"bun-common"`.
   */
  codec?: "bun-common" | "bun-nest" | ChannelCodec;
  /**
   * This channel's validation, over the client's (`createClient`'s
   * `validate`: `request` for sends, `response` for what arrives); `false`
   * turns it all off. Default: the client's.
   */
  validate?: ChannelValidationConfig | false;
  /**
   * What encrypts this channel's messages: `createEncryptor({ publicKeys })`,
   * from `@bunnery/encryption`. Needed for a channel declared `encrypted:
   * true`, and refused for any other: `channel()` throws a `ConfigError`.
   */
  encryptor?: ChannelEncryptor;
  /**
   * For debugging, in development: called with each message the channel's
   * connection sends, once it is handed to the socket, and each one it
   * receives, before it is handled, as the codec writes and reads them. On an
   * encrypted channel, that is before a message is encrypted and after it is
   * opened, which the network tab does not show. A connection shared by
   * several `channel()` calls tells each of their `onExchange` of every
   * message. What is sent does not change; an error it throws, or a
   * promise it returns rejects with, is logged to the client's logger, and
   * the channel goes on. Default: none.
   */
  onExchange?: (exchange: ChannelExchange) => void | Promise<void>;
}

/** One message of a channel, as {@link ChannelOptions.onExchange} is given it. */
export interface ChannelExchange {
  /** `"send"` for a message the client sent, `"receive"` for one it received. */
  readonly direction: "send" | "receive";
  /**
   * The message as the codec wrote it or reads it: text, or bytes (an
   * `ArrayBuffer` is a copy). On an encrypted channel, its plain content.
   */
  readonly data: Payload;
}

/** A message's arguments after its type: its data (none for a message without), then the call's options. */
type DataArgs<D, O> = [D] extends [undefined]
  ? [data?: undefined, options?: O]
  : undefined extends D
    ? [data?: D, options?: O]
    : [data: D, options?: O];

/** The types the client sends. */
type SendType<E extends ChannelEntry> = keyof E["receives"] & string;

/** The types the client receives. */
type PushType<E extends ChannelEntry> = keyof E["sends"] & string;

/** The type answering `T`, `never` when none does. */
type ReplyOf<E extends ChannelEntry, T> = E extends { replies: infer R }
  ? T extends keyof R
    ? R[T] & PushType<E>
    : never
  : never;

/** The types `request()` takes: those `replies` maps. */
type RequestType<E extends ChannelEntry> = {
  [T in SendType<E>]: [ReplyOf<E, T>] extends [never] ? never : T;
}[SendType<E>];

/** A received message's data, after JSON. */
type Data<E extends ChannelEntry, T> = Jsonify<
  E["sends"][T & keyof E["sends"]]
>;

/** A push as `messages()` yields it with no type. */
type PushOf<E extends ChannelEntry> = {
  [T in PushType<E>]: { type: T; data: Data<E, T> };
}[PushType<E>];

/** The channel's state. */
type ChannelState = "connecting" | "open" | "reconnecting" | "closed";

/** What `on` takes: a received type, or a client event. */
type EventName<E extends ChannelEntry> =
  PushType<E> | "$state" | "$error" | "$invalid";

/** The listener for `N`. */
type Listener<E extends ChannelEntry, N> = N extends "$state"
  ? (state: ChannelState) => void
  : N extends "$error"
    ? (error: ChannelError | ValidationError | ChannelClosedError) => void
    : N extends "$invalid"
      ? (error: ValidationError) => void
      : (data: Data<E, N>, frame: { type: N; id?: string }) => void;

/** `send`'s options. */
interface SendOptions {
  /** This message's validation, over the channel's and the client's; `false` skips it. Default: the channel's. */
  validate?: PartValidation;
}

/** `request`'s options. */
interface RequestOptions extends SendOptions {
  /** Milliseconds before the request rejects with {@link RequestTimeoutError}; `false` for none. Default: the client's `timeout` (30 s). */
  timeout?: number | false;
  /** Send it again after a reconnect instead of rejecting with {@link DisconnectedError} (for an idempotent request). Default `false`. */
  retry?: boolean;
}

/** `sendWhenReady`'s options. */
interface ReadyOptions extends SendOptions {
  /** The socket's `bufferedAmount` to wait under, bytes. Default `1_048_576` (1 MiB). */
  highWaterMark?: number;
}

/** A typed channel: what {@link channel} returns. */
export interface ChannelClient<E extends ChannelEntry = ChannelEntry> {
  /**
   * Sends a message the server receives, checked first (a failure throws
   * `ValidationError` and writes nothing); buffered while disconnected.
   * Never waits. Throws {@link ChannelClosedError} once the channel is
   * closed, with `offline: "fail"` while disconnected, or when the offline
   * buffer is full.
   */
  send: <T extends SendType<E>>(
    type: T,
    ...args: DataArgs<E["receives"][T], SendOptions>
  ) => void;
  /** Sends a request and resolves with its reply's data (a type `replies` maps). */
  request: <T extends RequestType<E>>(
    type: T,
    ...args: DataArgs<E["receives"][T], RequestOptions>
  ) => Promise<Data<E, ReplyOf<E, T>>>;
  /** Waits until {@link bufferedAmount} is under `highWaterMark`, then sends; rejects where `send` throws. */
  sendWhenReady: <T extends SendType<E>>(
    type: T,
    ...args: DataArgs<E["receives"][T], ReadyOptions>
  ) => Promise<void>;
  /**
   * Listens for a pushed message type (a frame without an id, or with one no
   * request of this client sent), or a client event: `$state` (every state
   * change), `$error` (an error frame no request waits for, a deferred
   * send's failure, a push refused under `"throw"`, the close that ended the
   * channel), `$invalid` (a frame `"drop"` discarded). Returns the
   * function that removes it. A listener that throws is logged.
   */
  on: <N extends EventName<E>>(name: N, listener: Listener<E, N>) => () => void;
  /**
   * The pushes, as an async iterator (every type as `{ type, data }`, or one
   * type's data); it ends when the channel closes. It buffers what it has
   * not taken yet.
   */
  messages: {
    (): AsyncIterableIterator<PushOf<E>>;
    <T extends PushType<E>>(type: T): AsyncIterableIterator<Data<E, T>>;
  };
  /** Closes this handle: its requests reject with {@link ChannelClosedError}, its iterators end; the socket closes with the last handle. */
  close: () => void;
  /** `"connecting"` until the first open, `"open"`, `"reconnecting"` after a drop, `"closed"`. */
  readonly state: ChannelState;
  /** The socket's `bufferedAmount`: bytes queued, not yet sent (`0` while disconnected). */
  readonly bufferedAmount: number;
}

/* ------------------------------------------------------------------------ */
/* Runtime                                                                   */
/* ------------------------------------------------------------------------ */

/** The symbol the client keeps its configuration under (`client.ts`). */
const CONFIG = Symbol.for("@bunnery/client");

/** The default fatal close codes. */
const FATAL: CloseCodes = [1007, 1008, [4400, 4499]];

/** `JSON.parse`, typed as what it returns. */
const parseJson: (text: string) => JsonValue = JSON.parse;

/** Whether `value` is bytes (@bunnery/nest's adapter sends those base64, in a binary packet). */
const isBytes = (value: unknown): value is ArrayBufferView | ArrayBuffer =>
  ArrayBuffer.isView(value) || value instanceof ArrayBuffer;

/** The `"bun-common"` codec: `defineChannel`'s envelope. */
const BUN_COMMON: ChannelCodec = {
  encode: ({ type, id, data }, { idField }) =>
    JSON.stringify(
      id === undefined ? { type, data } : { type, [idField]: id, data },
    ),
  decode(raw, { idField }) {
    const frame = parseJson(
      typeof raw === "string" ? raw : new TextDecoder().decode(raw),
    );
    if (!isJsonObject(frame) || typeof frame.type !== "string")
      return undefined;
    // @bunnery/common's error frame carries the echoed id as `id` whatever the
    // channel's idField (`channelErrorFrame`); a message under the idField.
    const id =
      frame[idField] ?? (frame.type === "error" ? frame.id : undefined);
    if (frame.type === "error" && "code" in frame)
      return readErrorFrame(frame, typeof id === "string" ? id : undefined);
    return typeof id === "string"
      ? { type: frame.type, id, data: frame.data }
      : { type: frame.type, data: frame.data };
  },
};

/** How deep {@link isJsonInput} looks before it gives up (a cycle). */
const MAX_DEPTH = 64;

/** Whether a value is sent as it is: JSON, with `Date`s and `undefined` members. */
function isJsonInput(value: unknown, depth = 0): value is JsonInput {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    value instanceof Date
  )
    return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || depth >= MAX_DEPTH) return false;
  if (Array.isArray(value))
    return value.every((item) => isJsonInput(item, depth + 1));
  const proto = Reflect.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  return Object.values(value).every(
    (member) => member === undefined || isJsonInput(member, depth + 1),
  );
}

/**
 * A BYO schema's output as a codec takes it: bytes and JSON as they are,
 * anything else as its JSON form (what the built-in codec writes for it).
 */
function readSentData(value: Carried): SentData | undefined {
  if (value === undefined || isBytes(value) || isJsonInput(value)) return value;
  const text = JSON.stringify(value);
  return text === undefined ? undefined : parseJson(text);
}

/**
 * An error frame a built-in codec read: its code one the connection takes,
 * a numeric status, its issues a list and its detail text, the frame's other
 * members kept. Anything else throws, so the frame is logged and ignored.
 */
function readErrorFrame(
  frame: JsonObject,
  id: string | undefined,
): CodecErrorFrame {
  const code = FRAME_CODES.find((known) => known === frame.code);
  const { status, detail } = frame;
  const issues =
    frame.issues === undefined ? undefined : readIssues(frame.issues);
  if (
    code === undefined ||
    typeof status !== "number" ||
    (frame.issues !== undefined && issues === undefined) ||
    (detail !== undefined && typeof detail !== "string")
  )
    throw new TypeError("an error frame does not have the error frame's shape");
  return {
    ...frame,
    type: "error",
    id,
    code,
    status,
    ...(issues === undefined ? {} : { issues }),
    ...(detail === undefined ? {} : { detail }),
  };
}

/** One argument of a @bunnery/nest packet: JSON, or bytes from base64. */
type PacketArg = JsonValue | Uint8Array;

/** A binary packet's base64 arguments (those `binary` marks, every string without it) as bytes. */
function unbase64(
  args: readonly JsonValue[],
  marks: JsonValue | undefined,
): PacketArg[] {
  return args.map((arg, at) =>
    typeof arg === "string" && (!Array.isArray(marks) || marks.includes(at))
      ? Uint8Array.from(atob(arg), (char) => char.charCodeAt(0))
      : arg,
  );
}

/** An event's arguments as one payload, as @bunnery/nest's adapter maps them: the one, an array of several, none. */
function payloadOf(args: readonly PacketArg[]): ReceivedData | undefined {
  return args.length > 1 ? args : args[0];
}

/**
 * The `"bun-nest"` codec: @bunnery/nest's packets, `MessageEventTypes`
 * (`EVENT` 2, `ACK` 3, `ERROR` 4, `BINARY_EVENT` 5, `BINARY_ACK` 6).
 *
 * - A message is an `EVENT` `[type, data]` (`[type]` with no data), a
 *   request's carrying the id as a number, as socket.io's client sends it;
 *   bytes are a `BINARY_EVENT`, base64.
 * - An `ACK` (or `BINARY_ACK`) is the reply of the request with its id,
 *   read as that request's reply type (`replyOf`); one no request waits for
 *   is ignored.
 * - An `EVENT` from the server is a push, never a reply (a server event
 *   asking for an ack, `emitWithAck`, is not supported: its id is dropped).
 *   `["exception", { status, code, issues?, ackId? }]`, what @bunnery/nest's
 *   `ValidationExceptionFilter` emits, is an error frame. When the frame
 *   carries `ackId`, the id of the event that failed, the request with that
 *   id rejects at once with its {@link ChannelError} (and `$error` is not
 *   emitted, as for any error frame a request waits for); without one (a
 *   server before `ackId`) it reaches `$error` and the request times out.
 *   Any other `exception` is a push of that type, except one with an
 *   `ackId` a request waits on (a `WsException` or a thrown handler): that
 *   request rejects with a `ChannelError` of code `"EXCEPTION"`, the
 *   frame's `message` as `detail`.
 * - `ERROR` is a push of type `"error"`, its data the message; `CONNECT`
 *   and `DISCONNECT` are ignored.
 *
 * @param replyOf The reply type of the request waiting with an id.
 */
function bunNestCodec(
  replyOf: (id: string) => string | undefined,
): ChannelCodec {
  return {
    encode: ({ type, id, data }) => {
      const binary = isBytes(data);
      let arg: SentData | undefined = data;
      if (binary) {
        const bytes = ArrayBuffer.isView(data)
          ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
          : new Uint8Array(data);
        let text = "";
        for (const byte of bytes) text += String.fromCharCode(byte);
        arg = btoa(text);
      }
      return JSON.stringify({
        type: binary ? 5 : 2,
        namespace: "/",
        ...(id === undefined ? {} : { id: /^\d+$/.test(id) ? Number(id) : id }),
        data: data === undefined ? [type] : [type, arg],
        ...(binary ? { binary: [0] } : {}),
      });
    },
    decode(raw) {
      const packet = parseJson(
        typeof raw === "string" ? raw : new TextDecoder().decode(raw),
      );
      if (!isJsonObject(packet)) return undefined;
      const kind = packet.type;
      if (kind === 4) return { type: "error", data: packet.data };
      if (!Array.isArray(packet.data)) return undefined;
      const args: readonly PacketArg[] =
        kind === 5 || kind === 6
          ? unbase64(
              kind === 5 ? packet.data.slice(1) : packet.data,
              // An event's marks count from its first argument, after the name.
              packet.binary,
            )
          : kind === 2
            ? packet.data.slice(1)
            : packet.data;
      if (kind === 3 || kind === 6) {
        const id =
          typeof packet.id === "number" || typeof packet.id === "string"
            ? String(packet.id)
            : undefined;
        const reply = id === undefined ? undefined : replyOf(id);
        return reply === undefined
          ? undefined
          : { type: reply, id, data: payloadOf(args) };
      }
      const type = packet.data[0];
      if ((kind !== 2 && kind !== 5) || typeof type !== "string")
        return undefined;
      const data = payloadOf(args);
      if (type === "exception" && isJsonObject(data)) {
        // The id of the event that failed, when it asked for an ack (`ackId`).
        const { ackId, ...frame } = data;
        const id =
          typeof ackId === "number" || typeof ackId === "string"
            ? String(ackId)
            : undefined;
        if (
          typeof frame.status === "number" &&
          CODES.some((code) => code === frame.code)
        )
          // The filter's frame, as an error frame (`Connection` reads `code`),
          // rejecting the request whose id it carries.
          return readErrorFrame(frame, id);
        // Any other failed handler: when a request waits on that id the ack
        // will never come, so it fails now; otherwise a push, as before.
        if (id !== undefined && replyOf(id) !== undefined)
          return {
            type: "error",
            id,
            code: "EXCEPTION",
            status: typeof frame.status === "number" ? frame.status : 500,
            ...(typeof frame.message === "string"
              ? { detail: frame.message }
              : {}),
          };
      }
      return { type, data };
    },
  };
}

/** The checks module, imported on first use and shared by every channel. */
let checksModule: Promise<typeof import("./channelChecks")> | undefined;

/** The sockets, by URL and subprotocol. */
const SOCKETS = new Map<string, Connection>();

/**
 * Those of the encrypted channels, by encryptor: a handle never shares a
 * socket that is not encrypted as its own would be.
 */
const ENCRYPTED = new WeakMap<ChannelEncryptor, Map<string, Connection>>();

/** The close code of an encrypted connection that broke. The next one has new keys. */
const BROKEN = 4700;

/** The most bytes that may wait on an encrypted connection: they are encrypted one message at a time. */
const MAX_WAITING_BYTES = 64 * 1024 * 1024;

/**
 * The one `process` read here, `process.env.NODE_ENV`, as `client.ts`
 * reads it (a type, erased; a bundler's define replaces it).
 */
declare const process: {
  /** The environment; only `NODE_ENV` is read. */
  readonly env: Readonly<Record<string, string | undefined>>;
};

/** Development unless the configuration or `NODE_ENV` says production. */
function isDevelopment(config: ClientConfig): boolean {
  if (config.mode !== undefined) return config.mode === "development";
  try {
    return process.env.NODE_ENV !== "production";
  } catch {
    return true;
  }
}

/** Whether a validation level could turn a check on: an object with a key but `onFailure` that is not `false`. */
function mayCheck(level: object | false | undefined): boolean {
  return (
    typeof level === "object" &&
    Object.entries(level).some(
      ([name, value]) =>
        name !== "onFailure" && value !== false && value !== undefined,
    )
  );
}

/** The page's `requestAnimationFrame` and `location`, when there are (`lib/` is checked without the DOM's; read with `typeof`). */
declare const requestAnimationFrame:
  ((callback: () => void) => number) | undefined;
declare const location: { readonly href?: string } | undefined;

/** The page's `requestAnimationFrame`, when there is one. */
const RAF =
  typeof requestAnimationFrame === "function"
    ? requestAnimationFrame
    : undefined;

/** Waits one animation frame, or 16 ms outside a browser. */
function nextFrame(): Promise<void> {
  return new Promise((resolve) =>
    typeof RAF === "function" ? RAF(() => resolve()) : setTimeout(resolve, 16),
  );
}

/**
 * A channel's options as the runtime reads them: its `resubscribe` an
 * object, called by {@link resubscribe} (any channel's options are these).
 */
type OpenedOptions = Omit<ChannelOpenOptions<ChannelEntry>, "resubscribe"> & {
  /** `ChannelOptions.resubscribe`. */
  readonly resubscribe?: object;
};

/** What a callback returned, settled: resolves once a promise it returned does. */
async function readSettled(value: unknown): Promise<undefined> {
  await Promise.resolve(value);
  return undefined;
}

/** Calls the options' `resubscribe` (on them) with the channel's client; resolves after it. */
async function resubscribe(
  options: OpenedOptions,
  client: ChannelClient,
): Promise<void> {
  const callback = options.resubscribe;
  if (typeof callback === "function")
    await readSettled(Reflect.apply(callback, options, [client]));
}

/** What a channel is, as a contract or a descriptor gives it. */
interface Facts {
  /** The route path. */
  readonly path: string;
  /** The envelope's correlation field. */
  readonly idField: string;
  /** The replies map. */
  readonly replies: Readonly<Record<string, string>>;
  /** The subprotocol to offer. */
  readonly subprotocol: string | undefined;
  /** The shared contract, when one was given. */
  readonly contract: ChannelContract | undefined;
  /** A generated descriptor's codec, when it names one. */
  readonly codec: "bun-common" | "bun-nest" | undefined;
  /** Whether its messages are encrypted. */
  readonly encrypted: boolean;
}

/** A request waiting for its reply. */
interface Pending {
  /** Its correlation id. */
  readonly id: string;
  /** The handle that sent it. */
  readonly handle: Handle;
  /** Its message type. */
  readonly type: string;
  /** The reply's type. */
  readonly reply: string;
  /** The encoded frame, for a resend. */
  readonly payload: Payload;
  /** Send it again after a reconnect. */
  readonly retry: boolean;
  /** Settles it with the reply's data. */
  resolve: (value: Carried) => void;
  /** Settles it with an error. */
  reject: (error: Error) => void;
}

/** One socket, shared by every handle on its URL. */
class Connection {
  /** The socket, while one is open or opening. */
  ws: Socket | undefined;
  /** The socket's state. */
  state: ChannelState = "connecting";
  /** The handles on it. */
  readonly handles = new Set<Handle>();
  /** The requests waiting, by id. */
  readonly pending = new Map<string, Pending>();
  /** Requests to send again on the next open (`retry: true`). */
  readonly resend: Pending[] = [];
  /** Messages written while disconnected. */
  readonly buffer: Payload[] = [];
  /** The id counter. */
  #next = 0;
  /** Reconnect attempts since the last stable socket. */
  #attempt = 0;
  /** The reconnect, stable, watchdog and ping timers. */
  readonly #timers: Record<
    "reconnect" | "stable" | "watchdog" | "ping",
    ReturnType<typeof setTimeout> | undefined
  > = {
    reconnect: undefined,
    stable: undefined,
    watchdog: undefined,
    ping: undefined,
  };
  /** The codec. */
  readonly codec: ChannelCodec;
  /** The envelope, for the codec. */
  readonly envelope: { readonly idField: string };

  /**
   * @param key     Its key in {@link SOCKETS}.
   * @param url     The socket URL.
   * @param facts   The channel's facts.
   * @param options The first handle's options (the transport's).
   * @param logger  Where problems are logged.
   * @param sockets The map it is kept in.
   */
  constructor(
    readonly key: string,
    readonly url: string,
    readonly facts: Facts,
    readonly options: OpenedOptions,
    readonly logger: Pick<Console, "warn" | "error">,
    readonly sockets: Map<string, Connection>,
  ) {
    const codec = options.codec ?? facts.codec;
    this.codec =
      codec === "bun-nest"
        ? bunNestCodec((id) => this.pending.get(id)?.reply)
        : codec === undefined || codec === "bun-common"
          ? BUN_COMMON
          : codec;
    this.envelope = { idField: facts.idField };
    this.#open();
  }

  /** Opens a socket. */
  #open(): void {
    const { facts, url } = this;
    const protocols =
      facts.subprotocol === undefined ? [] : [facts.subprotocol];
    if (facts.encrypted) {
      void this.#openEncrypted(protocols);
      return;
    }
    const ws = new WebSocket(url, protocols);
    ws.binaryType = "arraybuffer";
    this.#use(ws);
  }

  /** Opens a socket that encrypts; meanwhile there is none, so what is sent waits in the buffer. */
  async #openEncrypted(protocols: readonly string[]): Promise<void> {
    try {
      const open = await this.options.encryptor!["~channel"]();
      // Closed while that was loading.
      if (this.state !== "closed") this.#use(open(this.url, protocols));
    } catch (error) {
      this.logger.error(
        `${this.facts.path}: the encrypted connection could not be opened`,
        error,
      );
      this.#dropped(undefined, BROKEN, "");
    }
  }

  /** Takes `ws` as the socket. */
  #use(ws: Socket): void {
    this.ws = ws;
    ws.onopen = () => void this.#opened(ws);
    ws.onmessage = (event: { data: string | ArrayBuffer }) => {
      if (ws === this.ws) this.#tell("receive", event.data);
      this.#frame(ws, event.data);
    };
    ws.onclose = (event: { code: number; reason: string }) =>
      this.#dropped(ws, event.code, event.reason);
  }

  /** Sends `payload` on `ws`, and tells the handles' `onExchange`. */
  #send(ws: Socket, payload: Payload): void {
    ws.send(payload);
    this.#tell("send", payload);
  }

  /** Tells each handle's `onExchange` of a message; what one throws is logged. */
  #tell(direction: ChannelExchange["direction"], data: Payload): void {
    for (const { options, logger } of this.handles)
      if (options.onExchange)
        // Async, so that a throw is caught as a rejection is; called at once.
        (async () =>
          options.onExchange!({
            direction,
            // A copy of bytes that arrive: what the codec reads stays as it came.
            data: data instanceof ArrayBuffer ? data.slice(0) : data,
          }))().catch((error: unknown) =>
          logger.error(`${this.facts.path}: onExchange threw`, error),
        );
  }

  /** Moves to `state`, telling every handle. */
  #state(state: ChannelState): void {
    if (this.state === state) return;
    this.state = state;
    for (const handle of this.handles) handle.emit("$state", state);
  }

  /** The socket opened: resubscribe, resend, flush. */
  async #opened(ws: Socket): Promise<void> {
    if (ws !== this.ws) return;
    this.#state("open");
    this.#arm();
    const stableAfter =
      this.options.reconnect === false
        ? 0
        : (this.options.reconnect?.stableAfterMs ?? 60_000);
    this.#timers.stable = setTimeout(() => {
      this.#attempt = 0;
    }, stableAfter);
    for (const handle of [...this.handles]) {
      try {
        await resubscribe(handle.options, handle.typed);
      } catch (error) {
        handle.logger.error(`${this.facts.path}: resubscribe threw`, error);
      }
    }
    if (ws !== this.ws || ws.readyState !== 1) return;
    for (const pending of this.resend.splice(0)) {
      this.pending.set(pending.id, pending);
      this.#send(ws, pending.payload);
    }
    for (const payload of this.buffer.splice(0)) this.#send(ws, payload);
  }

  /** (Re)arms the heartbeat watchdog and the ping timer: any frame counts. */
  #arm(): void {
    const { heartbeat, ping } = this.options;
    clearTimeout(this.#timers.watchdog);
    clearTimeout(this.#timers.ping);
    if (heartbeat !== undefined) {
      this.#timers.watchdog = setTimeout(
        () => this.#lost(),
        heartbeat.intervalMs * 2 + (heartbeat.slackMs ?? 5_000),
      );
    }
    if (ping !== undefined) {
      const send = (): void => {
        if (this.ws?.readyState === 1)
          this.#send(
            this.ws,
            this.codec.encode({ type: ping.type }, this.envelope),
          );
        this.#timers.ping = setTimeout(send, ping.intervalMs);
      };
      this.#timers.ping = setTimeout(send, ping.intervalMs);
    }
  }

  /** The heartbeat went quiet: close with 4000 and reconnect. */
  #lost(): void {
    const ws = this.ws;
    if (ws === undefined) return;
    ws.onclose = null;
    ws.close(4000, "heartbeat lost");
    this.#dropped(ws, 4000, "heartbeat lost");
  }

  /** Handles one frame. */
  #frame(ws: Socket, raw: string | ArrayBuffer): void {
    if (ws !== this.ws) return;
    this.#arm();
    let message:
      ChannelMessage<string, ReceivedData> | CodecErrorFrame | undefined;
    try {
      message = this.codec.decode(raw, this.envelope);
    } catch (error) {
      this.logger.warn(
        `${this.facts.path}: a frame could not be decoded`,
        error,
      );
      return;
    }
    if (message === undefined) return;
    const id = typeof message.id === "string" ? message.id : undefined;
    const pending = id === undefined ? undefined : this.pending.get(id);
    if (message.type === "error" && "code" in message) {
      // The error frame is always checked, with its fixed shape (§5).
      const { code, status, issues, detail } = message;
      if (
        !FRAME_CODES.includes(code) ||
        typeof status !== "number" ||
        (issues !== undefined && !Array.isArray(issues)) ||
        (detail !== undefined && typeof detail !== "string")
      ) {
        this.logger.warn(
          `${this.facts.path}: an error frame does not have the error frame's shape; ignored`,
        );
        return;
      }
      if (pending !== undefined) {
        this.pending.delete(id!);
        pending.reject(
          new ChannelError(this.facts.path, message, pending.type),
        );
        return;
      }
      const error = new ChannelError(this.facts.path, message);
      // Each handle's `$error`, or its own logger when it has none.
      for (const handle of this.handles)
        if (!handle.emit("$error", error)) handle.logger.warn(error.message);
      return;
    }
    if (pending !== undefined && pending.reply === message.type) {
      this.pending.delete(id!);
      pending.handle.reply(
        pending,
        "data" in message ? message.data : undefined,
      );
      return;
    }
    for (const handle of this.handles) handle.push(message);
  }

  /** The socket closed: reject or keep the requests, then reconnect or end. */
  #dropped(ws: Socket | undefined, code: number, reason: string): void {
    if (ws !== this.ws) return;
    this.ws = undefined;
    for (const timer of Object.values(this.#timers)) clearTimeout(timer);
    for (const [id, pending] of this.pending) {
      this.pending.delete(id);
      if (pending.retry) this.resend.push(pending);
      else pending.reject(new DisconnectedError(this.facts.path, code, reason));
    }
    if (this.state === "closed") return;
    if (this.facts.encrypted && code === BROKEN && reason !== "")
      this.logger.warn(
        `${this.facts.path}: the encrypted connection was closed (${reason})`,
      );
    const fatal = (this.options.fatalCloseCodes ?? FATAL).some((entry) =>
      typeof entry === "number"
        ? entry === code
        : code >= entry[0] && code <= entry[1],
    );
    if (this.options.reconnect === false || fatal) {
      this.end(
        new ChannelClosedError(
          this.facts.path,
          reason || "the server closed the channel",
          code,
        ),
      );
      return;
    }
    const { initialMs = 500, maxMs = 30_000 } = this.options.reconnect ?? {};
    const ceiling = Math.min(maxMs, initialMs * 2 ** this.#attempt++);
    this.#state(this.state === "connecting" ? "connecting" : "reconnecting");
    this.#timers.reconnect = setTimeout(
      () => this.#open(),
      ceiling / 2 + (ceiling / 2) * Math.random(),
    );
  }

  /** Ends the socket for good: every handle closed with `error` (none for the last `close()`). */
  end(error?: ChannelClosedError): void {
    this.sockets.delete(this.key);
    for (const timer of Object.values(this.#timers)) clearTimeout(timer);
    const closed =
      error ?? new ChannelClosedError(this.facts.path, "the channel is closed");
    for (const pending of [...this.pending.values(), ...this.resend])
      pending.reject(closed);
    this.buffer.length = 0;
    const ws = this.ws;
    this.ws = undefined;
    ws?.close(1000);
    for (const handle of [...this.handles])
      handle.ended(closed, error !== undefined);
    this.state = "closed";
  }

  /** Writes `payload`, or buffers it while disconnected; throws when it can do neither. */
  write(payload: Payload): void {
    // Here, and not where it is encrypted: what waits is sent after a
    // reconnect, when nobody is left to tell.
    if (
      this.facts.encrypted &&
      typeof payload !== "string" &&
      !isBytes(payload)
    )
      throw new TypeError(
        `${this.facts.path}: an encrypted channel sends text or bytes`,
      );
    if (this.ws?.readyState === 1) {
      if (this.facts.encrypted && this.ws.bufferedAmount > MAX_WAITING_BYTES)
        throw new ChannelClosedError(
          this.facts.path,
          "more than 64 MiB wait to be encrypted and sent: use sendWhenReady()",
        );
      this.#send(this.ws, payload);
      return;
    }
    const offline = this.options.offline ?? { buffer: 100 };
    if (offline === "fail" || this.buffer.length >= offline.buffer)
      throw new ChannelClosedError(
        this.facts.path,
        offline === "fail"
          ? 'disconnected (offline: "fail")'
          : `the offline buffer is full (${offline.buffer} messages)`,
      );
    this.buffer.push(payload);
  }

  /** Registers a request and writes it. */
  request(
    handle: Handle,
    type: string,
    data: SentData | undefined,
    options: RequestOptions,
    resolve: (value: Carried) => void,
    reject: (error: Error) => void,
  ): void {
    const reply = this.facts.replies[type];
    if (reply === undefined)
      throw new ClientError(
        `${this.facts.path}: "${type}" has no reply declared (replies)`,
        { key: this.facts.path },
      );
    const id = String(++this.#next);
    const timeout = options.timeout ?? handle.timeout;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pending: Pending = {
      id,
      handle,
      type,
      reply,
      payload: this.codec.encode({ type, id, data }, this.envelope),
      retry: options.retry === true,
      resolve,
      reject,
    };
    // Settling (once) clears the timer and the request's every entry.
    const settle =
      <T>(fn: (value: T) => void) =>
      (value: T): void => {
        clearTimeout(timer);
        this.pending.delete(id);
        const at = this.resend.indexOf(pending);
        if (at !== -1) this.resend.splice(at, 1);
        handle.requests.delete(pending);
        fn(value);
      };
    pending.resolve = settle(resolve);
    pending.reject = settle(reject);
    this.write(pending.payload);
    this.pending.set(id, pending);
    handle.requests.add(pending);
    if (timeout !== false)
      timer = setTimeout(
        () =>
          pending.reject(
            new RequestTimeoutError(this.facts.path, type, id, timeout),
          ),
        timeout,
      );
  }
}

/** A drop of a frame `"drop"` asked for (or a refused push). */
const DROPPED = Symbol("dropped");

/** One iterator of `messages()`. */
interface Iteration {
  /** The type it yields, or every type. */
  readonly type: string | undefined;
  /** Takes a value. */
  readonly push: (value: Carried) => void;
  /** Ends it. */
  readonly end: () => void;
}

/** A handle's client as the runtime calls it (untyped; {@link ChannelClient} types it). */
interface RuntimeClient {
  /** `ChannelClient.send`. */
  send: (type: string, data?: SentData, options?: SendOptions) => void;
  /** `ChannelClient.request`. */
  request: (
    type: string,
    data?: SentData,
    options?: RequestOptions,
  ) => Promise<Carried>;
  /** `ChannelClient.sendWhenReady`. */
  sendWhenReady: (
    type: string,
    data?: SentData,
    options?: ReadyOptions,
  ) => Promise<void>;
  /** `ChannelClient.on`. */
  on: (name: string, listener: (...args: never[]) => void) => () => void;
  /** `ChannelClient.messages`. */
  messages: (type?: string) => AsyncIterableIterator<Carried>;
  /** `ChannelClient.close`. */
  close: () => void;
  /** `ChannelClient.state`. */
  readonly state: ChannelState;
  /** `ChannelClient.bufferedAmount`. */
  readonly bufferedAmount: number;
}

/** One `channel()` handle. */
class Handle {
  /** The client this handle is. */
  readonly client: RuntimeClient;
  /** The same client, under the channel's types: what `channel()` returns and `resubscribe` is given. */
  readonly typed: ChannelClient;
  /** The listeners, by name. */
  readonly #listeners = new Map<string, Set<(...args: never[]) => void>>();
  /** The `messages()` iterators. */
  readonly #iterations = new Set<Iteration>();
  /** Its requests waiting. */
  readonly requests = new Set<Pending>();
  /** The checks, once loaded; `undefined` while loading, or when nothing checks. */
  #checks: ChannelChecks | undefined;
  /** The checks loading; `undefined` when nothing checks. */
  readonly #loading: Promise<ChannelChecks | undefined> | undefined;
  /** Sends waiting for a check, in order. */
  #tail: Promise<void> = Promise.resolve();
  /** How many sends wait for a check. */
  #deferred = 0;
  /** Received frames, handled in order. */
  #rx: Promise<void> = Promise.resolve();
  /** Why this handle closed, once it has. */
  #closed: ChannelClosedError | undefined;
  /** The default request timeout. */
  readonly timeout: number | false;
  /**
   * Where this handle's warnings go: its own client's `logger` (a shared
   * socket logs connection problems through the first handle's).
   */
  readonly logger: Pick<Console, "warn" | "error">;

  /**
   * @param conn    Its socket.
   * @param facts   The channel's facts.
   * @param options Its options.
   * @param config  The client's configuration.
   */
  constructor(
    readonly conn: Connection,
    readonly facts: Facts,
    readonly options: OpenedOptions,
    readonly config: ClientConfig,
  ) {
    this.timeout = config.timeout ?? 30_000;
    this.logger = config.logger ?? console;
    const development = isDevelopment(config);
    const hasSource =
      facts.contract !== undefined || config.schemas !== undefined;
    if (
      config.validate !== false &&
      options.validate !== false &&
      ((hasSource && (development || mayCheck(config.validate))) ||
        mayCheck(options.validate))
    ) {
      const source = config.schemas;
      this.#loading = (checksModule ??= import("./channelChecks"))
        .then((module) =>
          module.createChannelChecks({
            key: facts.path,
            development,
            levels: [config.validate, options.validate],
            contract: facts.contract?.contract,
            meta: facts,
            schemas:
              facts.contract !== undefined || source === undefined
                ? undefined
                : async () =>
                    typeof source === "function" ? await source() : source,
            ValidationError,
          }),
        )
        .then(
          (checks) => (this.#checks = checks),
          (error: unknown) => {
            this.logger.error(
              `${facts.path}: the channel's checks failed to load; nothing is checked`,
              error,
            );
            return undefined;
          },
        );
    }
    const state = (): ChannelState =>
      this.#closed === undefined ? conn.state : "closed";
    this.client = {
      send: (type, data, options) => {
        this.#alive();
        this.#outgoing(type, data, options?.validate, (value) =>
          conn.write(conn.codec.encode({ type, data: value }, conn.envelope)),
        )?.catch((error: unknown) => this.#report(readCause(error)));
      },
      request: (type, data, options = {}) =>
        new Promise((resolve, reject) => {
          this.#alive();
          this.#outgoing(type, data, options.validate, (value) =>
            conn.request(this, type, value, options, resolve, reject),
          )?.catch((error: unknown) => reject(readCause(error)));
        }),
      sendWhenReady: async (type, data, options = {}) => {
        while (
          this.#alive() &&
          (conn.ws?.bufferedAmount ?? 0) >= (options.highWaterMark ?? 1 << 20)
        )
          await nextFrame();
        await this.#outgoing(type, data, options.validate, (value) =>
          conn.write(conn.codec.encode({ type, data: value }, conn.envelope)),
        );
      },
      on: (name, listener) => {
        let set = this.#listeners.get(name);
        if (set === undefined) this.#listeners.set(name, (set = new Set()));
        set.add(listener);
        return () => void set.delete(listener);
      },
      messages: (type) => this.#messages(type),
      close: () => this.#close(),
      get state() {
        return state();
      },
      get bufferedAmount() {
        return conn.ws?.bufferedAmount ?? 0;
      },
    };
    // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/consistent-type-assertions -- channel()'s facade: a channel contract is erased to AnyContract once its keys leave the type; the client and its sender are typed by the contract the caller names, and its schemas check them at run time
    this.typed = this.client as unknown as ChannelClient;
  }

  /** Throws when this handle is closed; `true` otherwise. */
  #alive(): true {
    if (this.#closed !== undefined) throw this.#closed;
    return true;
  }

  /**
   * Checks one outgoing message and writes it with `write`: at once when the
   * check is synchronous and nothing waits before it (a failure under
   * `"throw"` throws here), else in order once its check settled (a promise
   * that rejects with the failure).
   */
  #outgoing(
    type: string,
    data: SentData | undefined,
    validate: PartValidation | undefined,
    write: (value: SentData | undefined) => void,
  ): Promise<void> | undefined {
    if (this.#loading === undefined) {
      write(data);
      return undefined;
    }
    const checks = this.#checks;
    if (checks !== undefined && this.#deferred === 0) {
      const verdict = checks.send(type, data, validate);
      if (!(verdict instanceof Promise)) {
        write(this.#sent(checks, verdict, data));
        return undefined;
      }
    }
    this.#deferred++;
    const run = this.#tail.then(async () => {
      const loaded = await this.#loading;
      this.#alive();
      if (loaded === undefined) return write(data);
      write(this.#sent(loaded, await loaded.send(type, data, validate), data));
    });
    this.#tail = run.then(
      () => void this.#deferred--,
      () => void this.#deferred--,
    );
    return run;
  }

  /**
   * A send's verdict under the failure mode: the value to write (the data
   * as given, or a BYO schema's output as the codec takes it), or a throw.
   */
  #sent(
    checks: ChannelChecks,
    verdict: Verdict,
    data: SentData | undefined,
  ): SentData | undefined {
    if (verdict.error !== undefined) {
      const mode = checks.onSend;
      if (mode === "throw") throw verdict.error;
      if (mode === "warn") this.logger.warn(verdict.error.message);
      else mode(verdict.error);
    }
    return verdict.value === data ? data : readSentData(verdict.value);
  }

  /**
   * A received frame's verdict under the failure mode: the value to deliver,
   * or {@link DROPPED}; `reject` takes a `"throw"` (a request's), else it
   * reaches `$error`.
   */
  async #received(
    type: string,
    data: Carried,
    reject?: (error: Error) => void,
  ): Promise<Carried | typeof DROPPED> {
    const checks = this.#checks ?? (await this.#loading);
    if (checks === undefined) return data;
    const verdict = await checks.receive(type, data);
    const error = verdict.error;
    if (error === undefined) return verdict.value;
    const mode = checks.onReceive;
    if (mode === "warn") {
      this.logger.warn(error.message);
      return verdict.value;
    }
    if (mode === "drop") {
      this.emit("$invalid", error);
      reject?.(error);
      return DROPPED;
    }
    try {
      if (mode === "throw") throw error;
      mode(error);
      return verdict.value;
    } catch (thrown) {
      if (reject === undefined) this.#report(readCause(thrown));
      else reject(readCause(thrown));
      return DROPPED;
    }
  }

  /** Hands a reply to its request, after the receive check (in order with the pushes). */
  reply(pending: Pending, data: Carried): void {
    this.#rx = this.#rx.then(async () => {
      const value = await this.#received(pending.reply, data, pending.reject);
      if (value !== DROPPED) pending.resolve(value);
    });
  }

  /** Hands a push to the listeners and iterators, after the receive check, in order. */
  push(message: ChannelMessage<string, ReceivedData>): void {
    if (this.#closed !== undefined) return;
    this.#rx = this.#rx.then(async () => {
      const value = await this.#received(message.type, message.data);
      if (value === DROPPED || this.#closed !== undefined) return;
      const frame =
        message.id === undefined
          ? { type: message.type }
          : { type: message.type, id: message.id };
      this.emit(message.type, value, frame);
      for (const iteration of this.#iterations) {
        if (iteration.type === undefined)
          iteration.push({ type: message.type, data: value });
        else if (iteration.type === message.type) iteration.push(value);
      }
    });
  }

  /** Calls the listeners of `name`; `true` when there was one. A listener that throws is logged. */
  emit(name: string, ...args: Carried[]): boolean {
    const set = this.#listeners.get(name);
    for (const listener of set ?? []) {
      try {
        Reflect.apply(listener, undefined, args);
      } catch (error) {
        this.logger.error(
          `${this.facts.path}: a "${name}" listener threw`,
          error,
        );
      }
    }
    return set !== undefined && set.size > 0;
  }

  /** A failure no caller can see: to `$error`, or the log. */
  #report(error: Error): void {
    if (!this.emit("$error", error)) this.logger.warn(error.message);
  }

  /** `messages()`: an iterator over the pushes. */
  #messages(type: string | undefined): AsyncIterableIterator<Carried> {
    const queue: Carried[] = [];
    let done = this.#closed !== undefined;
    let wake: (() => void) | undefined;
    const iteration: Iteration = {
      type,
      push: (value) => {
        queue.push(value);
        wake?.();
      },
      end: () => {
        done = true;
        wake?.();
      },
    };
    if (!done) this.#iterations.add(iteration);
    const iterator: AsyncIterableIterator<Carried> = {
      [Symbol.asyncIterator]: () => iterator,
      next: async () => {
        for (;;) {
          if (queue.length > 0) return { value: queue.shift(), done: false };
          if (done) return { value: undefined, done: true };
          await new Promise<void>((resolve) => (wake = resolve));
          wake = undefined;
        }
      },
      return: () => {
        this.#iterations.delete(iteration);
        iteration.end();
        queue.length = 0;
        return Promise.resolve({ value: undefined, done: true });
      },
    };
    return iterator;
  }

  /** This handle's `close()`. */
  #close(): void {
    if (this.#closed !== undefined) return;
    this.ended(
      new ChannelClosedError(this.facts.path, "the channel is closed"),
      false,
    );
    if (this.conn.handles.size === 0) this.conn.end();
  }

  /** Ends this handle: its requests rejected, its iterators ended, `$state` "closed" (and `$error` for a close the client will not retry). */
  ended(error: ChannelClosedError, report: boolean): void {
    if (this.#closed !== undefined) return;
    this.#closed = error;
    this.conn.handles.delete(this);
    for (const pending of [...this.requests]) pending.reject(error);
    for (const iteration of this.#iterations) iteration.end();
    this.#iterations.clear();
    if (report) this.#report(error);
    this.emit("$state", "closed");
  }
}

/**
 * Opens a typed channel from a shared `channelContract()` result:
 * typed by its spec, checked by its own schemas.
 *
 * @param api      The client (`createClient`): its `baseUrl` (`http` → `ws`),
 *   `mode`, `validate`, `timeout` and `logger` apply.
 * @param contract The channel's contract, from a browser-safe module.
 * @param options  The URL's `params` and `query`, and {@link ChannelOptions}.
 * @throws TypeError when a message type starts with `$` (the client's
 *   events' prefix).
 */
export function channel<const S extends ChannelSpec>(
  api: { readonly url: (...args: never[]) => string },
  contract: ChannelContract<S>,
  ...options: ContractArgs<S>
): ChannelClient<ChannelEntryOf<S>>;
/**
 * Opens a typed channel from a generated descriptor
 * (`channels["/rooms/:room"]` of `bun-client generate --asyncapi`): typed by
 * its `Channels` entry, checked by the generated zod module's
 * `channelSchemas` when the client's `schemas` source has them.
 *
 * @param api        The client (`createClient`).
 * @param descriptor The channel's generated descriptor.
 * @param options    The URL's `params` and `query`, and {@link ChannelOptions}.
 */
export function channel<E extends ChannelEntry>(
  api: { readonly url: (...args: never[]) => string },
  descriptor: ChannelDescriptor<E>,
  ...options: OpenArgs<E>
): ChannelClient<E>;
export function channel(
  api: {
    readonly url: (...args: never[]) => string;
    readonly [CONFIG]?: ClientConfig;
  },
  source: ChannelContract | ChannelDescriptor,
  options: object = {},
): ChannelClient {
  // unchecked: the overloads type the options; the implementation's parameter cannot be their type (TS2394), so it takes any object.
  const opened: OpenedOptions = options;
  const config = api[CONFIG] ?? {};
  let facts: Facts;
  if ("spec" in source) {
    const { meta, spec } = source;
    for (const type of [
      ...Object.keys(spec.receives),
      ...Object.keys(spec.sends),
    ])
      if (type.startsWith("$"))
        throw new TypeError(
          `channel(): the message type "${type}" starts with "$", which the client's events use`,
        );
    facts = {
      path: meta.path,
      idField: meta.idField ?? meta.envelope.idField,
      replies: meta.replies,
      subprotocol: meta.subprotocol,
      contract: source,
      codec: undefined,
      encrypted: meta.encrypted === true,
    };
  } else {
    facts = {
      path: source.path,
      idField: source.idField ?? "id",
      replies: source.replies ?? {},
      subprotocol: source.subprotocol,
      contract: undefined,
      codec: source.codec,
      encrypted: source.encrypted === true,
    };
  }
  const { encryptor } = opened;
  if (
    facts.encrypted
      ? typeof encryptor?.["~channel"] !== "function"
      : encryptor !== undefined
  )
    throw new ConfigError(
      facts.encrypted
        ? `channel("${facts.path}"): the channel is encrypted, so it needs the encryptor option, what createEncryptor() of @bunnery/encryption returns`
        : `channel("${facts.path}"): got an encryptor, and the channel is not encrypted: declare it with encrypted: true`,
    );
  let url = String(
    Reflect.apply(api.url, api, [
      facts.path,
      { params: opened.params, query: opened.query },
    ]),
  );
  if (!/^[a-z][a-z\d+.-]*:/i.test(url)) {
    const base = typeof location === "object" ? location?.href : undefined;
    if (!base)
      throw new ClientError(
        `${facts.path}: "${url}" is relative, and there is no page to resolve it against; give the client an absolute baseUrl`,
        { key: facts.path },
      );
    url = new URL(url, base).href;
  }
  url = url.replace(/^http(s?):/i, "ws$1:");
  const key = `${url} ${facts.subprotocol ?? ""}`;
  let sockets = encryptor === undefined ? SOCKETS : ENCRYPTED.get(encryptor);
  if (sockets === undefined)
    ENCRYPTED.set(encryptor!, (sockets = new Map<string, Connection>()));
  let conn = sockets.get(key);
  if (conn === undefined) {
    const logger = config.logger ?? console;
    conn = new Connection(key, url, facts, opened, logger, sockets);
    sockets.set(key, conn);
  }
  const handle = new Handle(conn, facts, opened, config);
  conn.handles.add(handle);
  // A handle joining an open socket resubscribes at once (the socket's
  // next open runs it with the others).
  if (conn.state === "open")
    void resubscribe(opened, handle.typed).catch((error: unknown) =>
      handle.logger.error(`${facts.path}: resubscribe threw`, error),
    );
  return handle.typed;
}
