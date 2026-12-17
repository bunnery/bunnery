/**
 * Seals the reply to an opened request. The key comes from the request's own
 * exchange, as Oblivious HTTP derives it (RFC 9458, section 4.4):
 *
 * ```
 * secret  = Export("bunnery/encryption/1 response", 32)   RFC 9180, 5.3
 * nonce   = 32 random bytes, sent in the reply
 * prk     = HKDF-Extract(enc | nonce, secret)
 * key     = HKDF-Expand(prk, "key", 32)
 * base    = HKDF-Expand(prk, "nonce", 12)
 * ```
 *
 * Record `n` is then sealed as a request's is. It is synchronous, so a reply
 * is sealed where it is produced. The opening half is `../reply.ts`.
 */
import type { OpenedMessage } from "./decryptor";
import { randomBytes } from "node:crypto";
import { concat, u32, utf8 } from "../bytes";
import {
  NONCE_BYTES,
  recordAad,
  recordNonce,
  REPLY_LABEL,
  REPLY_NONCE_BYTES,
  REPLY_PREFIX,
} from "../format";
import { suiteId } from "../hpke";
import { exportSecret, hmac, sealAead } from "./hpke";

/** The most records one key seals: their number is 32 bits of the nonce. */
const MAX_RECORDS = 2 ** 32;

/** Seals one reply's records, in order. */
export interface ReplySealer {
  /** What the reply starts with, before its first record. */
  readonly prefix: Uint8Array<ArrayBuffer>;
  /**
   * The next record, with its length before it. `content` is at most
   * `RECORD_BYTES` long, and only the last one may be empty.
   */
  readonly seal: (
    content: Uint8Array,
    last: boolean,
  ) => Uint8Array<ArrayBuffer>;
}

/**
 * Starts the reply to `exchange`, under a key of its own: a fresh nonce makes
 * it differ from any other reply to the same request.
 *
 * @param exchange What opening the request gave.
 * @param nonce    The reply's nonce. Default: 32 random bytes, which every
 *                 real reply must have; tests pass a known one.
 */
export function replySealer(
  { suite, enc, exporterSecret }: Omit<OpenedMessage, "content">,
  nonce: Uint8Array = randomBytes(REPLY_NONCE_BYTES),
): ReplySealer {
  const secret = exportSecret(
    { exporterSecret },
    suiteId(suite),
    utf8(REPLY_LABEL),
  );
  const prk = hmac(concat(enc, nonce), secret);
  const key = hmac(prk, utf8("key\x01"));
  const baseNonce = hmac(prk, utf8("nonce\x01")).slice(0, NONCE_BYTES);
  let index = 0;
  return {
    prefix: concat(new Uint8Array(REPLY_PREFIX), nonce),
    seal(content, last) {
      // A repeated nonce would give the key away: better no reply.
      if (index === MAX_RECORDS)
        throw new RangeError("The reply has too many records for one key");
      const sealed = sealAead(
        key,
        recordNonce(baseNonce, index++),
        recordAad(last),
        content,
      );
      return concat(u32(sealed.length), sealed);
    },
  };
}
