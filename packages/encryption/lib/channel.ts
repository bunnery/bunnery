/**
 * The client half of an encrypted WebSocket channel: a socket with the part of
 * `WebSocket` that `@bunnery/client`'s `channel()` uses, whose messages are
 * sealed and opened on the way. It is loaded when a first channel is opened
 * (`"~channel"` in `encryptor.ts`). The server half is `server/channel.ts`.
 *
 * The keys come from the hello's own exchange and from 32 random bytes of the
 * server, with the derivation of a reply (RFC 9458, section 4.4):
 *
 * ```
 * secret  = Export("bunnery/encryption/1 channel", 32)   RFC 9180, 5.3
 * prk     = HKDF-Extract(enc | answer nonce, secret)
 * key     = HKDF-Expand(prk, "client key" or "server key", 32)
 * base    = HKDF-Expand(prk, "client nonce" or "server nonce", 12)
 * ```
 */
import type { Encryptor, Seal, SealedMessage } from "./encryptor";
import type { HelloHead } from "./channelFormat";
import type { ChannelSocket } from "./types";
import { concat, utf8 } from "./bytes";
import {
  ANSWER_NONCE_BYTES,
  ANSWER_PREFIX,
  BROKEN,
  CHANNEL_LABEL,
  decodeFrame,
  encodeFrame,
  FRAME,
  frameNonces,
} from "./channelFormat";
import { EncryptionUnsupportedError } from "./errors";
import { joinContent, NONCE_BYTES } from "./format";
import { HASH_BYTES, hmac, labeledExpand, subtle, suiteId } from "./hpke";

/** How long the server may take to answer the hello, in ms. */
const ANSWER_MS = 10_000;
/** The most bytes that may wait to be opened. Past it the connection fails: a frame cannot be skipped. */
const MAX_WAITING_BYTES = 64 * 1024 * 1024;
/** A refused hello's close code. */
const REFUSED = 1008;

/** What a hello's exchange leaves for the connection's keys. */
type Exchange = Pick<SealedMessage, "suite" | "enc" | "exporterSecret">;

/** An open connection's keys at work. */
export interface Link {
  /** Seals the next frame to the server. */
  readonly seal: (
    content: Uint8Array<ArrayBuffer>,
  ) => Promise<Uint8Array<ArrayBuffer>>;
  /** Opens the next frame of the server, to its content. */
  readonly open: (
    frame: Uint8Array<ArrayBuffer>,
  ) => Promise<Uint8Array<ArrayBuffer>>;
}

/** What a caller may change about one connection: see `"~channel"` in `encryptor.ts`. */
export type OpenOptions = NonNullable<
  Parameters<Awaited<ReturnType<Encryptor["~channel"]>>>[2]
>;

/** The `WebSocket` underneath a connection. */
type RawSocket = ReturnType<NonNullable<OpenOptions["socket"]>>;

/**
 * Seals the hello for a connection to `url`; with `refused`, for another key
 * than that one if there is one. With `address`, that path and query are
 * sealed instead of the URL's own.
 */
export function sealHello(
  seal: Seal,
  url: string,
  protocols: readonly string[],
  refused?: SealedMessage["key"],
  address?: string,
): Promise<SealedMessage> {
  // As written: the server compares the strings, so nothing is normalised.
  const { pathname, search } =
    address === undefined
      ? new URL(url)
      : {
          pathname: address.split("?", 1)[0],
          search: address.slice(address.split("?", 1)[0].length),
        };
  const head: HelloHead = {
    c: pathname,
    ...(search === "" || search === "?" ? {} : { q: search.slice(1) }),
    ...(protocols.length === 0 ? {} : { sp: protocols.join() }),
  };
  return seal(joinContent(head, new Uint8Array(0)), refused);
}

/**
 * Reads the server's answer to the hello sealed with `exchange`.
 *
 * @throws for anything but an answer to this very hello by the holder of the
 *   private key.
 */
export async function acceptAnswer(
  { suite, enc, exporterSecret }: Exchange,
  answer: ArrayBuffer,
): Promise<Link> {
  const nonceAt = ANSWER_PREFIX.length;
  const frameAt = nonceAt + ANSWER_NONCE_BYTES;
  const bytes = new Uint8Array(answer);
  if (
    bytes.length < frameAt ||
    String(bytes.subarray(0, nonceAt)) !== String(ANSWER_PREFIX)
  )
    throw new Error("DECRYPTION_FAILED");
  const prk = await hmac(
    concat(enc, bytes.subarray(nonceAt, frameAt)),
    await hmac(
      exporterSecret,
      labeledExpand(suiteId(suite), "sec", utf8(CHANNEL_LABEL), HASH_BYTES),
    ),
  );
  /** What one side protects its frames with. */
  const direction = async (side: "client" | "server") => ({
    key: await subtle().importKey(
      "raw",
      await hmac(prk, utf8(`${side} key\x01`)),
      "AES-GCM",
      false,
      [side === "client" ? "encrypt" : "decrypt"],
    ),
    nonce: frameNonces(
      (await hmac(prk, utf8(`${side} nonce\x01`))).slice(0, NONCE_BYTES),
    ),
  });
  const [client, server] = [
    await direction("client"),
    await direction("server"),
  ];
  const link: Link = {
    seal: async (content) =>
      new Uint8Array(
        await subtle().encrypt(
          { name: "AES-GCM", iv: client.nonce(content.length) },
          client.key,
          content,
        ),
      ),
    open: async (frame) =>
      new Uint8Array(
        await subtle().decrypt(
          { name: "AES-GCM", iv: server.nonce(frame.byteLength) },
          server.key,
          frame,
        ),
      ),
  };
  // The first frame proves that the server has the private key, and that it
  // took this hello: nothing is sent before it is checked.
  const first = await link.open(bytes.subarray(frameAt));
  if (String(first) !== String(FRAME.accepted))
    throw new Error("DECRYPTION_FAILED");
  return link;
}

/**
 * Opens an encrypted connection. It is open once the server has answered the
 * hello. Messages go and arrive in order. One that does not open ends the
 * connection, with the code {@link BROKEN}, and no message after it is
 * delivered.
 *
 * Whoever sends keeps `bufferedAmount` within bounds: `channel()` refuses a
 * message when too much waits.
 *
 * @param forget  Has the next hello load the key anew, when this one's load
 *                did not end.
 * @param options The address to seal instead of the URL's, and what makes
 *                the `WebSocket` underneath.
 */
export function openChannelSocket(
  seal: Seal,
  url: string,
  protocols: readonly string[],
  forget = (): void => {},
  // Checked by the caller: `connectJobsLive()` refuses a bad one at once.
  { address, socket: makeSocket }: OpenOptions = {},
): ChannelSocket {
  /** The `WebSocket` underneath. Another takes its place when the first one's key was refused. */
  let raw: RawSocket;
  let link: Link | undefined;
  let state: 0 | 1 | 2 | 3 = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Messages to seal, in order, and their bytes. */
  const outgoing: Uint8Array<ArrayBuffer>[] = [];
  let outgoingBytes = 0;
  let sealing = false;
  /** How to close once what was sent before is out. */
  let closing: [code?: number, reason?: string] | undefined;
  /** The frames being opened, one after another, and their bytes. */
  let arriving: Promise<void> = Promise.resolve();
  let arrivingBytes = 0;

  const socket: ChannelSocket = {
    onopen: null,
    onmessage: null,
    onclose: null,
    get readyState() {
      return state;
    },
    get bufferedAmount() {
      return outgoingBytes + (raw.bufferedAmount ?? 0);
    },
    send(data) {
      if (state !== 1) return;
      const content = encodeFrame(data);
      outgoing.push(content);
      outgoingBytes += content.length;
      void pump();
    },
    close(code, reason) {
      if (state >= 2) return;
      state = 2;
      clearTimeout(timer);
      if (outgoing.length === 0) raw.close(code, reason);
      else closing = [code, reason];
    },
  };

  // Functions: the state changes while something is awaited.
  const ended = (): boolean => state === 3;
  const opening = (): boolean => state === 0;

  /** The end, told once. */
  const finish = (code: number, reason: string): void => {
    if (ended()) return;
    state = 3;
    clearTimeout(timer);
    outgoing.length = outgoingBytes = 0;
    socket.onclose?.({ code, reason });
  };

  /**
   * Ends the connection from this side, without waiting for the server's part
   * in it. What the server is told is readable on the way: a code, never an
   * error's message.
   */
  const fail = (reason: string, code = BROKEN, told = reason): void => {
    if (ended()) return;
    // 1008 is not a page's to send.
    raw.close(BROKEN, told);
    finish(code, reason);
  };

  /** The end when the key took too long: a source may never answer. */
  const tooLate = (): void => {
    forget();
    fail(
      "the public key could not be loaded: it took over 10 s",
      BROKEN,
      "KEY_UNAVAILABLE",
    );
  };

  /** Seals and sends what waits, one after another. */
  async function pump(): Promise<void> {
    if (sealing) return;
    sealing = true;
    try {
      for (let next = outgoing[0]; next !== undefined; next = outgoing[0]) {
        const frame = await link!.seal(next);
        if (ended()) return;
        raw.send(frame);
        outgoing.shift();
        outgoingBytes -= next.length;
      }
      if (closing !== undefined) raw.close(...closing);
    } catch (error) {
      fail(error instanceof RangeError ? "KEY_LIMIT" : "ENCRYPTION_FAILED");
    } finally {
      sealing = false;
    }
  }

  /** Connects, with the hello `again` when the first one's key was refused. */
  const connect = (again?: SealedMessage): void => {
    const ws: RawSocket =
      makeSocket === undefined
        ? new WebSocket(url, [...protocols])
        : makeSocket(url, [...protocols]);
    ws.binaryType = "arraybuffer";
    raw = ws;
    let hello: SealedMessage | undefined;
    const sealed =
      again === undefined
        ? sealHello(seal, url, protocols, undefined, address)
        : Promise.resolve(again);
    // Read where the socket opens, which may never happen.
    sealed.catch(() => {});

    // eslint-disable-next-line @typescript-eslint/no-misused-promises -- it catches what it awaits, and the socket uses nothing a handler answers
    ws.onopen = async () => {
      timer = setTimeout(
        () => (hello === undefined ? tooLate() : fail("ANSWER_TIMEOUT")),
        ANSWER_MS,
      );
      try {
        const message = await sealed;
        if (ws.readyState !== 1) return;
        ws.send(message.message);
        hello = message;
      } catch (error) {
        // A browser that cannot encrypt never will; a key may load next time.
        if (error instanceof EncryptionUnsupportedError)
          fail(error.message, REFUSED, "ENCRYPTION_UNSUPPORTED");
        else
          fail(
            `the public key could not be loaded: ${error instanceof Error ? error.message : String(error)}`,
            BROKEN,
            "KEY_UNAVAILABLE",
          );
      }
    };

    /** Opens one frame and hands it on. */
    const take = async (data: string | ArrayBuffer): Promise<void> => {
      if (ended()) return;
      let message: string | ArrayBuffer | undefined;
      try {
        // Text is never ours; nor is a frame before there is a hello to answer.
        if (typeof data === "string" || hello === undefined)
          throw new Error("DECRYPTION_FAILED");
        if (link === undefined) link = await acceptAnswer(hello, data);
        else {
          const opened = decodeFrame(await link.open(new Uint8Array(data)));
          if (opened === undefined) throw new Error("MALFORMED");
          message = typeof opened === "string" ? opened : opened.slice().buffer;
        }
      } catch (error) {
        fail(error instanceof RangeError ? "KEY_LIMIT" : "ENCRYPTION_FAILED");
        return;
      }
      // One that is closing hears nothing more, as a WebSocket does not.
      if (message !== undefined) {
        if (state === 1) socket.onmessage?.({ data: message });
      } else if (state === 0) {
        clearTimeout(timer);
        state = 1;
        socket.onopen?.();
      }
    };

    ws.onmessage = ({ data }: { data: string | ArrayBuffer }) => {
      if (ended()) return;
      const size = typeof data === "string" ? data.length : data.byteLength;
      arrivingBytes += size;
      if (arrivingBytes > MAX_WAITING_BYTES) return fail("TOO_MUCH_WAITING");
      arriving = arriving
        .then(() => take(data))
        .catch((error: unknown) => {
          // A listener's error is the page's, as it is with a WebSocket.
          setTimeout(() => {
            throw error;
          });
        })
        .then(() => void (arrivingBytes -= size));
    };

    // After the frames that came before it.
    ws.onclose = ({ code, reason }: { code: number; reason: string }) => {
      arriving = arriving.then(async () => {
        if (opening() && code === REFUSED) {
          // Too slow: the next one may be faster.
          if (reason === "HELLO_TIMEOUT") return finish(BROKEN, reason);
          // Once: the server has dropped the key since it was loaded.
          if (reason === "UNKNOWN_KEY" && again === undefined && hello) {
            clearTimeout(timer);
            timer = setTimeout(tooLate, ANSWER_MS);
            try {
              const next = await sealHello(
                seal,
                url,
                protocols,
                hello.key,
                address,
              );
              if (opening() && next.key.id !== hello.key.id) {
                clearTimeout(timer);
                return connect(next);
              }
            } catch {
              // No other key: the refusal stands.
            }
          }
        }
        finish(code, reason);
      });
    };
  };

  connect();
  return socket;
}

/**
 * What opens sockets with one encryptor's `seal`: see
 * {@link openChannelSocket}. Marked `"~options"`, so a caller can tell that
 * it takes its third argument.
 */
export const channelOpener = (
  seal: Seal,
  forget: () => void,
): Awaited<ReturnType<Encryptor["~channel"]>> =>
  Object.assign(
    (
      url: string,
      protocols: readonly string[],
      options?: OpenOptions,
    ): ChannelSocket =>
      openChannelSocket(seal, url, protocols, forget, options),
    { "~options": true as const },
  );
