/**
 * Opens an encrypted reply in a browser, record by record as it arrives. The
 * key comes from the request's own exchange, as Oblivious HTTP derives it
 * (RFC 9458, section 4.4), so a reply opens only with the request it answers.
 * The sealing half is `server/reply.ts`.
 */
import type { SealedMessage } from "./encryptor";
import type { ReplyHead } from "./format";
import { concat, utf8 } from "./bytes";
import { DecryptionError } from "./errors";
import {
  NONCE_BYTES,
  readContent,
  RECORD_BYTES,
  recordAad,
  recordNonce,
  REPLY_LABEL,
  REPLY_NONCE_BYTES,
  REPLY_PREFIX,
  TAG_BYTES,
} from "./format";
import { HASH_BYTES, hmac, labeledExpand, subtle, suiteId } from "./hpke";

/** A reply, opened as far as its head. */
export interface OpenedReply {
  /** Its head. */
  readonly head: ReplyHead;
  /** Its body: whole when it came in one record, else as it arrives. */
  readonly body: Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array>;
}

/** What a request's exchange leaves for its reply. */
type Exchange = Pick<SealedMessage, "suite" | "enc" | "exporterSecret">;

/** One record, opened. */
interface OpenedRecord {
  /** What it held. */
  readonly content: Uint8Array<ArrayBuffer>;
  /** Whether it was sealed as the reply's last. */
  readonly last: boolean;
}

/** Every damaged reply fails the same way. */
function failed(): DecryptionError {
  return new DecryptionError("DECRYPTION_FAILED");
}

/** The bytes of `stream` in the pieces that are asked for. */
function piecesOf(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  let held: Uint8Array = new Uint8Array(0);
  return {
    /** The next `length` bytes, or `undefined` when the stream ends before them. */
    async take(length: number): Promise<Uint8Array<ArrayBuffer> | undefined> {
      const parts = [held];
      let size = held.length;
      while (size < length) {
        const { done, value } = await reader.read();
        if (done) return undefined;
        parts.push(value);
        size += value.length;
      }
      const all = parts.length === 1 ? held : concat(...parts);
      held = all.subarray(length);
      return all.slice(0, length);
    },
    /** Whether nothing is left. */
    async ended(): Promise<boolean> {
      while (held.length === 0) {
        const { done, value } = await reader.read();
        if (done) return true;
        held = value;
      }
      return false;
    },
    /** Stops reading: the rest of the stream is not wanted. */
    cancel: (reason?: unknown): Promise<void> => reader.cancel(reason),
  };
}

/** A reply's records, in order, under the key its nonce and its request give. */
async function recordsOf(
  pieces: ReturnType<typeof piecesOf>,
  { suite, enc, exporterSecret }: Exchange,
): Promise<() => Promise<OpenedRecord>> {
  const prefix = await pieces.take(REPLY_PREFIX.length);
  const replyNonce = await pieces.take(REPLY_NONCE_BYTES);
  if (String(prefix) !== String(REPLY_PREFIX) || replyNonce === undefined)
    throw failed();
  const secret = await hmac(
    exporterSecret,
    labeledExpand(suiteId(suite), "sec", utf8(REPLY_LABEL), HASH_BYTES),
  );
  const prk = await hmac(concat(enc, replyNonce), secret);
  const baseNonce = (await hmac(prk, utf8("nonce\x01"))).slice(0, NONCE_BYTES);
  const key = await subtle().importKey(
    "raw",
    await hmac(prk, utf8("key\x01")),
    "AES-GCM",
    false,
    ["decrypt"],
  );
  let index = 0;
  return async () => {
    const size = await pieces.take(4);
    const length = size ? new DataView(size.buffer).getUint32(0) : 0;
    if (length < TAG_BYTES || length > RECORD_BYTES + TAG_BYTES) throw failed();
    const sealed = await pieces.take(length);
    if (sealed === undefined) throw failed();
    const iv = recordNonce(baseNonce, index++);
    // Only its tag says whether a record is the last: one that arrives has to
    // be opened at once, before it is known whether another follows.
    for (const last of [false, true])
      try {
        const content = new Uint8Array(
          await subtle().decrypt(
            { name: "AES-GCM", iv, additionalData: recordAad(last) },
            key,
            sealed,
          ),
        );
        if (last || content.length > 0) return { content, last };
      } catch {
        // The other kind, or damaged: the platform's error says nothing more.
      }
    throw failed();
  };
}

/** Nothing may follow the last record. */
async function checkEnd(pieces: ReturnType<typeof piecesOf>): Promise<void> {
  if (!(await pieces.ended())) throw failed();
}

/**
 * Opens the reply to a request sealed with `exchange`. The head is checked
 * before this answers; a body in several records is checked as it is read,
 * and one that was cut off, changed or added to fails its reader.
 *
 * @throws {DecryptionError} `DECRYPTION_FAILED`, or `MALFORMED` for a reply
 *   without a head.
 */
export async function openReply(
  stream: ReadableStream<Uint8Array>,
  exchange: Exchange,
): Promise<OpenedReply> {
  const pieces = piecesOf(stream);
  try {
    const next = await recordsOf(pieces, exchange);
    const first = await next();
    const { head, body } = readContent(first.content);
    if (
      typeof head.s !== "number" ||
      [head.t, head.d].some(
        (value) => value !== undefined && typeof value !== "string",
      )
    )
      throw new DecryptionError("MALFORMED");
    const { s, t, d } = head as unknown as ReplyHead;
    const opened = { s, t, d };
    if (first.last) {
      await checkEnd(pieces);
      return { head: opened, body };
    }
    return {
      head: opened,
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          if (body.length > 0) controller.enqueue(body);
        },
        async pull(controller) {
          try {
            const { content, last } = await next();
            if (content.length > 0) controller.enqueue(content);
            if (last) {
              await checkEnd(pieces);
              controller.close();
            }
          } catch (error) {
            void pieces.cancel(error).catch(() => {});
            throw error;
          }
        },
        cancel: pieces.cancel,
      }),
    };
  } catch (error) {
    void pieces.cancel(error).catch(() => {});
    throw error;
  }
}
