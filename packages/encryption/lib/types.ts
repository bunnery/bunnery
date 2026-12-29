/** The types both halves share. Types only: nothing here runs. */

/**
 * A value encrypted with a public key: a base64url string that only the
 * server holding the private key can read. `T` is the type of what is
 * inside, a claim by whoever encrypted it, so the server validates the value
 * after decrypting it.
 *
 * A plain `string` is not assignable to it: a request body typed with
 * `Encrypted<string>` does not compile when the plain value is passed by
 * mistake.
 */
export type Encrypted<T = object | string | number | boolean | null> =
  string & {
    /** Never present at run time: it only tells an encrypted string from a plain one. */
    readonly "~encrypted": T;
  };

/** Where keys come from: one or several in their text form, or a function that loads them. */
export type KeySource =
  | string
  | readonly string[]
  | (() => string | readonly string[] | Promise<string | readonly string[]>);

/** A {@link KeySource} that loads the keys. */
export type KeyLoader = Exclude<KeySource, string | readonly string[]>;

/** What names the use of a value, on both sides. */
export interface PurposeOptions {
  /**
   * What the value is for, such as `"card"`: 1 to 256 characters. It is
   * sealed into the message, so a value encrypted for one purpose is refused
   * when it is decrypted for another.
   */
  purpose: string;
}

/** What a `WebSocket` sends, and so what a channel's `send()` is given. */
export type ChannelPayload = string | ArrayBufferLike | Blob | ArrayBufferView;

/**
 * The part of a `WebSocket` a channel uses, its messages encrypted on the way:
 * what an encryptor gives `channel()` of `@bunnery/client`.
 */
export interface ChannelSocket {
  /** `0` until the server has accepted the encrypted connection, then as a `WebSocket`'s: `1` open, `2` closing, `3` closed. */
  readonly readyState: number;
  /** Bytes that wait to be encrypted or sent. */
  readonly bufferedAmount: number;
  /**
   * Sends a message, after those sent before it: text, an `ArrayBuffer` or a
   * view of one. Ignored unless it is open. Throws a `TypeError` for anything
   * else, a `Blob` included.
   */
  readonly send: (data: ChannelPayload) => void;
  /** Closes it, after what was sent before. */
  readonly close: (code?: number, reason?: string) => void;
  /** Called once it is open. */
  onopen: (() => void) | null;
  /** Called with each message, opened. */
  onmessage: ((event: { data: string | ArrayBuffer }) => void) | null;
  /** Called at the end, after the last message. */
  onclose: ((event: { code: number; reason: string }) => void) | null;
}

/** What the server half of a channel asks of a connection, to compare with what its hello says. */
export interface ChannelAddress {
  /** The path the client connected to. */
  readonly path: string;
  /** The query, without the `?`; empty for none. */
  readonly query: string;
  /** The channel's subprotocol, when it has one. */
  readonly subprotocol?: string;
}

/** One accepted connection's keys: what a decryptor gives a channel of `@bunnery/common`. */
export interface ChannelSession {
  /** What to send the client before anything else. */
  readonly answer: Uint8Array;
  /** Seals the next message to the client. Throws when the keys have done their share. */
  readonly seal: (message: string | Uint8Array) => Uint8Array;
  /** Opens the client's next message. Throws when it is not that one, unchanged. */
  readonly open: (frame: Uint8Array) => string | Uint8Array;
}
