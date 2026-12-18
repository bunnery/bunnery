import type { MountOptions } from "../../../lib/kit/browser/mount.ts";
import type { LiveSocket, LiveSocketConstructor } from "./client";

/**
 * The live-events socket, encrypted: what a host's `encryptor` opens, made to
 * look like the `WebSocket` the client builds. The encryptor's channel half
 * (its internal `"~channel"` member) is loaded at the first connection, and
 * again at the next when that load failed, so a console mounted without an
 * encryptor carries none of it.
 */

/** What an encryptor gives the console for its socket: the mount option's type. */
export type LiveEncryptor = Pick<
  NonNullable<MountOptions["encryptor"]>,
  "~channel"
>;

/** What opens one encrypted connection, once loaded. */
type Opener = Awaited<ReturnType<LiveEncryptor["~channel"]>>;

/** The close code given to the client when the encryption could not be loaded: a connection that never opened. */
const NOT_OPENED = 1006;

/**
 * A socket constructor whose sockets encrypt every message with `encryptor`.
 * Each socket is connecting (`readyState` `0`) while the encryption loads and
 * until the server has answered its first message; then it is open, and its
 * messages arrive as text, opened.
 */
export function encryptedSocketConstructor(
  encryptor: LiveEncryptor,
): LiveSocketConstructor {
  let loading: Promise<Opener> | undefined;
  const load = (): Promise<Opener> =>
    (loading ??= encryptor["~channel"]().catch((error: unknown) => {
      loading = undefined;
      throw error;
    }));

  return class EncryptedLiveSocket implements LiveSocket {
    onopen: LiveSocket["onopen"] = null;
    onmessage: LiveSocket["onmessage"] = null;
    onclose: LiveSocket["onclose"] = null;
    onerror: LiveSocket["onerror"] = null;
    /** The encrypted connection, once the encryption has loaded. */
    #inner: ReturnType<Opener> | undefined;
    /** Whether it was closed, or failed, before the connection existed. */
    #ended = false;

    constructor(url: string, protocols: string[]) {
      void load().then(
        (open) => {
          if (this.#ended) return;
          const inner = open(url, protocols);
          this.#inner = inner;
          inner.onopen = (() => this.onopen?.({})) as never;
          inner.onmessage = ((event: { data: unknown }) =>
            this.onmessage?.({ data: event.data })) as never;
          inner.onclose = ((event: { code: number; reason?: string }) =>
            this.onclose?.({
              code: event.code,
              reason: event.reason,
            })) as never;
        },
        () => {
          if (this.#ended) return;
          this.#ended = true;
          this.onclose?.({
            code: NOT_OPENED,
            reason: "ENCRYPTION_UNAVAILABLE",
          });
        },
      );
    }

    get readyState(): number {
      return this.#inner?.readyState ?? (this.#ended ? 3 : 0);
    }

    send(data: string): void {
      this.#inner?.send(data);
    }

    close(code?: number, reason?: string): void {
      if (this.#inner === undefined) this.#ended = true;
      else this.#inner.close(code, reason);
    }
  };
}
