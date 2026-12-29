/** The encrypting half, for a browser (or any sender that only has the public key). */
import type { EncryptedFetchOptions, EncryptedResponse } from "./fetch";
import type { Suite } from "./format";
import type { ParsedKey } from "./keys";
import type {
  ChannelSocket,
  Encrypted,
  KeyLoader,
  KeySource,
  PurposeOptions,
} from "./types";
import { toBase64Url } from "./bytes";
import {
  checkAudience,
  checkPurpose,
  encodeValue,
  infoOf,
  joinMessage,
  messagePrefix,
  splitRecords,
} from "./format";
import { encapsulate, schedule, sealRecords, suiteId } from "./hpke";
import { parseKeys, PUBLIC_PREFIX } from "./keys";

/** Options for {@link createEncryptor}. */
export interface EncryptorOptions {
  /**
   * The server's public key, `bxp1.…`, or several, of which the first is
   * used. Build it into the app: whoever can alter a key on its way to the
   * browser can read what is encrypted with it. A function loads it on the
   * first use and is not called again once it has answered.
   */
  publicKeys: KeySource;
  /**
   * A name both sides agree on, such as `"shop-production"`. A message for
   * one audience does not open in another. Default: none.
   */
  audience?: string;
  /**
   * Refuse to encrypt in a browser without ML-KEM, with an
   * `EncryptionUnsupportedError` whose `reason` is `"post-quantum"`, rather
   * than use X25519 alone. Default: `false`.
   */
  requirePostQuantum?: boolean;
}

/**
 * A handler of a socket's event: a method's type, so a `WebSocket`'s own
 * handlers fit it. What it answers is not used.
 */
type SocketHandler<E> = {
  /** The handler. */
  // eslint-disable-next-line @typescript-eslint/method-signature-style -- a method's parameter is bivariant, which lets a WebSocket's MessageEvent handler fit
  handle(event: E): void;
}["handle"];

/** The part of a `WebSocket` an encrypted connection runs over. */
interface ChannelRawSocket {
  /** Set to `"arraybuffer"` by the connection. */
  binaryType?: string;
  /** Bytes sent but not yet out. */
  readonly bufferedAmount?: number;
  /** `0` connecting, `1` open, `2` closing, `3` closed. */
  readonly readyState: number;
  /** Sends a frame. */
  readonly send: (data: Uint8Array<ArrayBuffer>) => void;
  /** Closes the connection. */
  readonly close: (code?: number, reason?: string) => void;
  /** Called once open. */
  onopen: SocketHandler<object> | null;
  /** Called with each frame. */
  onmessage: SocketHandler<{ data: string | ArrayBuffer }> | null;
  /** Called once closed. */
  onclose: SocketHandler<{ code: number; reason: string }> | null;
}

/** What a caller may change about one encrypted connection. */
interface ChannelOpenOptions {
  /**
   * The path, and after a `?` the query, sealed into the first message
   * instead of the URL's own: the address the server was told, for a client
   * that reaches it by another route. Must start with `/`.
   */
  readonly address?: string;
  /**
   * Makes the `WebSocket` underneath, for every connection this opens (the
   * one made again after the server dropped a key included), given the URL
   * and a copy of the subprotocols. Default: `new WebSocket(url, protocols)`.
   */
  readonly socket?: (url: string, protocols: string[]) => ChannelRawSocket;
}

/** What `"~channel"` loads: opens one encrypted connection. */
type ChannelOpener = ((
  url: string,
  protocols: readonly string[],
  options?: ChannelOpenOptions,
) => ChannelSocket) & {
  /** Present when the opener takes its third argument. */
  readonly "~options"?: true;
};

/** Encrypts with a server's public key; see {@link createEncryptor}. */
export interface Encryptor {
  /**
   * Encrypts one value into a string for a JSON body, a form field or
   * anywhere text goes. Each call gives another string, even for the same
   * value.
   *
   * @param value   A JSON value, or bytes (a `Uint8Array` or an
   *                `ArrayBuffer`), which come back as a `Uint8Array`. JSON's
   *                rules apply: a `Date` arrives as its string.
   * @param options What the value is for.
   */
  encrypt: <T>(value: T, options: PurposeOptions) => Promise<Encrypted<T>>;
  /**
   * For `channel()` of `@bunnery/client` and `connectJobsLive()` of
   * `@bunnery/jobs/api/contract`, given this encryptor as their `encryptor`
   * option: loads what opens an encrypted connection. Nothing for an app to
   * call.
   */
  readonly "~channel": () => Promise<ChannelOpener>;
  /**
   * For a UI given this encryptor as its `encryptor` option, such as
   * `mountJobsUi()` of `@bunnery/ui`: loads `encryptedFetch()` and returns it
   * for this encryptor. Nothing for an app to call: an app calls
   * `encryptedFetch()`.
   */
  readonly "~fetch": (
    options?: EncryptedFetchOptions,
  ) => Promise<
    (
      input: string | URL | Request,
      init?: RequestInit,
    ) => Promise<EncryptedResponse>
  >;
}

/** A sealed message, and what opens the reply to it. */
export interface SealedMessage {
  /** The message. */
  readonly message: Uint8Array<ArrayBuffer>;
  /** How its key was agreed. */
  readonly suite: Suite;
  /** Its encapsulated key. */
  readonly enc: Uint8Array<ArrayBuffer>;
  /** The secret the reply's key is exported from. */
  readonly exporterSecret: Uint8Array<ArrayBuffer>;
  /** The public key it was sealed for. */
  readonly key: ParsedKey;
}

/**
 * Seals a content. With `refused`, a key the server did not have, the keys
 * are loaded again first, when a function loads them.
 */
export type Seal = (
  content: Uint8Array<ArrayBuffer>,
  refused?: ParsedKey,
) => Promise<SealedMessage>;

/** An encryptor with what `encryptedFetch()` builds on. Not part of the package's interface. */
export interface SealingEncryptor extends Encryptor {
  /** Seals any content, not only a value. */
  readonly "~seal": Seal;
}

/**
 * Creates an encryptor from a server's public key. Each message is protected
 * against a future quantum computer (ML-KEM-768 with X25519) where the
 * browser can, and with X25519 alone where it cannot, unless
 * `requirePostQuantum` refuses that.
 *
 * ```ts
 * const encryptor = createEncryptor({ publicKeys: "bxp1.…" });
 * const card = await encryptor.encrypt("4242 4242 4242 4242", { purpose: "card" });
 * ```
 *
 * @throws {TypeError} for a malformed key, a private one, or a
 *   `requirePostQuantum` that is not a boolean.
 */
export function createEncryptor(options: EncryptorOptions): Encryptor {
  const audience = checkAudience(options.audience);
  const { publicKeys: source, requirePostQuantum = false } = options;
  // A build-time variable's "false" must not quietly mean true, nor "" false.
  if (typeof requirePostQuantum !== "boolean")
    throw new TypeError("requirePostQuantum must be true or false");
  const read = (keys: string | readonly string[]): ParsedKey =>
    parseKeys(keys, PUBLIC_PREFIX)[0];
  let key: ParsedKey | Promise<ParsedKey> | undefined;
  /** What loads the keys, when they are not given as text. */
  let loader: KeyLoader | undefined;
  // Keys given as text are read now, so a wrong one fails at start-up.
  if (typeof source === "function") loader = source;
  else key = read(source);
  /** Loads the key; a failed load is forgotten, so the next call tries again. */
  const load = (from: KeyLoader): Promise<ParsedKey> =>
    // `catch` on the promise: inside the function, one that throws at once
    // would clear `key` before it is set.
    (async () => read(await from()))().catch((error: unknown) => {
      key = undefined;
      throw error;
    });
  const seal: Seal = async (content, refused) => {
    if (refused !== undefined && loader !== undefined) {
      const held = key;
      // Only the first of several refused at once loads them again.
      if ((await held) === refused && key === held) key = undefined;
    }
    // No key in hand only when a function loads them.
    const used = await (key ??= load(loader!));
    const { suite, shared, enc } = await encapsulate(
      used.bytes,
      requirePostQuantum,
    );
    const prefix = messagePrefix(used.id, suite);
    const agreed = await schedule(
      shared,
      suiteId(suite),
      infoOf(prefix, audience),
    );
    const sealed = await sealRecords(agreed, splitRecords(content));
    return {
      message: joinMessage(prefix, enc, sealed),
      suite,
      enc,
      exporterSecret: agreed.exporterSecret,
      key: used,
    };
  };
  const encryptor: SealingEncryptor = {
    "~seal": seal,
    // Loaded when it is needed: most apps open no channel.
    "~channel": async () =>
      (await import("./channel")).channelOpener(seal, () => {
        // Still loading: a source that never answers is asked again.
        if (key instanceof Promise) key = undefined;
      }),
    // Loaded when it is needed too: a UI that sends whole requests asks for it.
    "~fetch": async (fetchOptions) =>
      (await import("./fetch")).encryptedFetch(encryptor, fetchOptions),
    async encrypt<T>(
      value: T,
      purposeOptions: PurposeOptions,
    ): Promise<Encrypted<T>> {
      const content = encodeValue(value, checkPurpose(purposeOptions));
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the brand of an encrypted string: only an assertion makes one, and encrypt() is the one place that does
      return toBase64Url((await seal(content)).message) as Encrypted<T>;
    },
  };
  return encryptor;
}
