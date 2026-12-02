/**
 * The current code of an `otpauth://totp/...` URI, as an authenticator app
 * computes it (RFC 6238: HMAC-SHA1 over the 30-second step, six digits, the
 * URI's own `digits` and `period` when it names them). The playground's
 * tests sign in with it, from the URI better-auth's two-factor plugin gave
 * the seeded operator, so they check the URI a person would scan.
 */
import { Buffer } from "node:buffer";
import { createHmac } from "node:crypto";

/** RFC 4648 base32's alphabet. */
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Decodes RFC 4648 base32 (padding and case ignored). */
function fromBase32(text: string): Buffer {
  const clean = text.replaceAll("=", "").toUpperCase();
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of clean) {
    const index = BASE32.indexOf(char);
    if (index === -1)
      throw new TypeError(`not base32: ${JSON.stringify(char)}`);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** The TOTP code `uri` gives at `at` (milliseconds since epoch; default now). */
export function totpCode(uri: string, at: number = Date.now()): string {
  const url = new URL(uri);
  const secret = url.searchParams.get("secret");
  if (url.protocol !== "otpauth:" || secret === null) {
    throw new TypeError("not an otpauth:// URI with a secret");
  }
  const digits = Number(url.searchParams.get("digits") ?? 6);
  const period = Number(url.searchParams.get("period") ?? 30);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / period)));
  const mac = createHmac("sha1", fromBase32(secret)).update(counter).digest();
  const offset = (mac.at(-1) ?? 0) & 0x0f;
  const binary = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** digits).padStart(digits, "0");
}
