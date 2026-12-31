import type {
  JobsLiveSocket,
  JobsLiveSocketFactory,
  SocketHandler,
} from "./client";

/**
 * The live-events socket, encrypted: what an `encryptor` opens, made to look
 * like the `WebSocket` the client builds. The encryptor's channel half (its
 * internal `"~channel"` member) is loaded at the first connection, and again
 * at the next when that load failed, so a client without an encryptor
 * carries none of it.
 */

/**
 * A socket an encrypted connection opens, as the encryptor gives it. Its
 * handlers are bivariant, so a socket typed with any event parameter fits.
 */
interface EncryptedChannelSocket {
  /** `0` until the server accepted the connection, then a `WebSocket`'s. */
  readonly readyState: number;
  /** Sends a message, sealed. */
  readonly send: (data: string) => void;
  /** Closes it, after what was sent before. */
  readonly close: (code?: number, reason?: string) => void;
  /** Called once it is open. */
  onopen: SocketHandler<never> | null;
  /** Called with each message, opened. */
  onmessage: SocketHandler<{ data: string | ArrayBuffer }> | null;
  /** Called at the end, after the last message. */
  onclose: SocketHandler<{ code: number; reason: string }> | null;
}

/** What may change about one encrypted connection. */
interface EncryptedOpenOptions {
  /** The path and query sealed in place of the URL's own. */
  readonly address?: string;
  /** Makes the `WebSocket` underneath. */
  readonly socket?: (url: string, protocols: string[]) => JobsLiveSocket;
}

/** What opens one encrypted connection, once loaded. */
type Opener = ((
  url: string,
  protocols: readonly string[],
  options?: EncryptedOpenOptions,
) => EncryptedChannelSocket) & {
  /** Present when the opener takes its third argument. */
  readonly "~options"?: true;
};

/**
 * What encrypts a live connection: what `createEncryptor()` of
 * `@bunnery/encryption` returns. Only its internal `"~channel"` member is
 * used, so any version of that package fits, and nothing here imports it.
 */
export interface JobsLiveEncryptor {
  /** Loads what opens an encrypted connection. Nothing for an app to call. */
  readonly "~channel": () => Promise<Opener>;
}

/** The close reason given to the client when the encryptor is too old for the options it was given. */
export const ENCRYPTION_OUTDATED = "ENCRYPTION_OUTDATED";

/** The close code given to the client when the encryption could not be loaded: a connection that never opened. */
const NOT_OPENED = 1006;

/** One encrypted connection, connecting until the encryption has loaded and the server has answered. */
class EncryptedLiveSocket implements JobsLiveSocket {
  onopen: JobsLiveSocket["onopen"] = null;
  onmessage: JobsLiveSocket["onmessage"] = null;
  onclose: JobsLiveSocket["onclose"] = null;
  onerror: JobsLiveSocket["onerror"] = null;
  /** The encrypted connection, once the encryption has loaded. */
  #inner: EncryptedChannelSocket | undefined;
  /** Whether it was closed, or failed, before the connection existed. */
  #ended = false;

  constructor(
    /** Loads the opener. */
    load: () => Promise<Opener>,
    /** The socket's URL. */
    url: string,
    /** The subprotocols to offer. */
    protocols: string[],
    /** What the opener is given; `undefined` for nothing. */
    options: EncryptedOpenOptions | undefined,
  ) {
    void load().then(
      (open) => {
        if (this.#ended) return;
        if (options !== undefined && open["~options"] !== true) {
          // It would seal the wrong address or connect without the app's headers.
          this.#fail(ENCRYPTION_OUTDATED);
          return;
        }
        const inner = open(url, protocols, options);
        this.#inner = inner;
        inner.onopen = () => this.onopen?.({});
        inner.onmessage = (event) => this.onmessage?.({ data: event.data });
        inner.onclose = (event) =>
          this.onclose?.({ code: event.code, reason: event.reason });
      },
      () => this.#fail("ENCRYPTION_UNAVAILABLE"),
    );
  }

  /** Ends before a connection existed. */
  #fail(reason: string): void {
    if (this.#ended) return;
    this.#ended = true;
    this.onclose?.({ code: NOT_OPENED, reason });
  }

  get readyState(): number {
    return this.#inner?.readyState ?? (this.#ended ? 3 : 0);
  }

  // The client sends text only; the connection seals it.
  send(data: string): void {
    this.#inner?.send(data);
  }

  close(code?: number, reason?: string): void {
    if (this.#inner === undefined) this.#ended = true;
    else this.#inner.close(code, reason);
  }
}

/**
 * A socket factory whose sockets encrypt every message with `encryptor`.
 * Each socket is connecting (`readyState` `0`) while the encryption loads and
 * until the server has answered its first message; then it is open, and its
 * messages arrive as text, opened.
 */
export function encryptedSocketFactory(
  encryptor: JobsLiveEncryptor,
  {
    sealedPath,
    createSocket,
  }: {
    /** The path and query to seal in place of the URL's. */
    readonly sealedPath?: string | undefined;
    /** Makes the `WebSocket` underneath. */
    readonly createSocket?: JobsLiveSocketFactory | undefined;
  },
): JobsLiveSocketFactory {
  let loading: Promise<Opener> | undefined;
  const load = (): Promise<Opener> =>
    (loading ??= encryptor["~channel"]().catch((error: unknown) => {
      loading = undefined;
      throw error;
    }));
  const options: EncryptedOpenOptions | undefined =
    sealedPath === undefined && createSocket === undefined
      ? undefined
      : {
          ...(sealedPath === undefined ? {} : { address: sealedPath }),
          ...(createSocket === undefined ? {} : { socket: createSocket }),
        };
  return (url, protocols) =>
    new EncryptedLiveSocket(load, url, protocols, options);
}
