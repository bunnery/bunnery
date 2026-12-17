/**
 * The server half of an encrypted WebSocket channel: it opens a client's
 * hello and keeps one connection's keys. Synchronous once the hello is open,
 * so messages are sealed and opened in the order they are sent and arrive. The
 * derivation is described in `../channel.ts`, the client half.
 */
import type { ChannelAddress, ChannelSession } from "../types";
import type { DecryptorInternals, OpenedMessage } from "./decryptor";
import { randomBytes } from "node:crypto";
import { concat, utf8 } from "../bytes";
import {
  ANSWER_NONCE_BYTES,
  ANSWER_PREFIX,
  CHANNEL_LABEL,
  decodeFrame,
  encodeFrame,
  FRAME,
  frameNonces,
  MAX_HELLO_BYTES,
} from "../channelFormat";
import { DecryptionError } from "../errors";
import { NONCE_BYTES, readContent, TAG_BYTES } from "../format";
import { suiteId } from "../hpke";
import { exportSecret, hmac, openAead, sealAead } from "./hpke";

const EMPTY = new Uint8Array(0);

/**
 * The keys of the connection `exchange` opened.
 *
 * @param nonce The answer's nonce. Default: 32 random bytes, which every real
 *              connection must have: they make a copied hello useless. Tests
 *              pass a known one.
 */
export function channelSession(
  { suite, enc, exporterSecret }: Omit<OpenedMessage, "content">,
  nonce: Uint8Array = randomBytes(ANSWER_NONCE_BYTES),
): ChannelSession {
  const prk = hmac(
    concat(enc, nonce),
    exportSecret({ exporterSecret }, suiteId(suite), utf8(CHANNEL_LABEL)),
  );
  /** What one side protects its frames with. */
  const direction = (side: "client" | "server") => ({
    key: hmac(prk, utf8(`${side} key\x01`)),
    nonce: frameNonces(
      hmac(prk, utf8(`${side} nonce\x01`)).slice(0, NONCE_BYTES),
    ),
  });
  const client = direction("client");
  const server = direction("server");
  const seal = (content: Uint8Array): Uint8Array<ArrayBuffer> =>
    sealAead(server.key, server.nonce(content.length), EMPTY, content);
  return {
    answer: concat(
      new Uint8Array(ANSWER_PREFIX),
      nonce,
      seal(new Uint8Array([FRAME.accepted])),
    ),
    seal: (message) => seal(encodeFrame(message)),
    open(frame) {
      // A type and a tag at least, before any key is used.
      const opened =
        frame.length > TAG_BYTES
          ? decodeFrame(
              openAead(client.key, client.nonce(frame.length), EMPTY, frame),
            )
          : undefined;
      if (opened === undefined) throw new DecryptionError("MALFORMED");
      return opened;
    },
  };
}

/**
 * Opens a client's hello for the connection at `address`.
 *
 * @param open What opens a message: the decryptor's.
 * @returns The connection's keys, or the code the hello is refused with.
 * @throws What a `keys` function failed with: the server's error, not the client's.
 */
export async function acceptHello(
  open: DecryptorInternals["open"],
  hello: Uint8Array,
  { path, query, subprotocol }: ChannelAddress,
): Promise<ChannelSession | string> {
  if (hello.length > MAX_HELLO_BYTES) return "MALFORMED";
  try {
    const { content, ...exchange } = await open(new Uint8Array(hello));
    const { head, body } = readContent(content);
    const { c, q = "", sp } = head;
    // Only a hello's head has a `c`: a request or a value is refused here.
    if (
      typeof c !== "string" ||
      typeof q !== "string" ||
      (sp !== undefined && typeof sp !== "string") ||
      body.length > 0
    )
      return "MALFORMED";
    return c === path && q === query && sp === subprotocol
      ? channelSession(exchange)
      : "WRONG_ROUTE";
  } catch (error) {
    if (!(error instanceof DecryptionError)) throw error;
    // A key source that is down is the server's failure, not the sender's.
    if ("cause" in error) throw error.cause;
    return error.code;
  }
}
