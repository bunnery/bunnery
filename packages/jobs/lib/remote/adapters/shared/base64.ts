/**
 * Base64 for the runtime adapters, on every runtime they are deployed to.
 *
 * The platform's `Uint8Array.fromBase64` and `toBase64` where it has them
 * (Bun, current V8 isolates and browsers), decided once at load; Node's own
 * `Buffer` where it has not (Node.js 24 has them only behind `--js-base-64`);
 * plain code anywhere else. No import: a runtime without `node:buffer`
 * (Cloudflare Workers without `nodejs_compat`) loads this module too.
 *
 * Internal: not exported.
 */

/** Whether the platform decodes base64 itself. */
const NATIVE_FROM = typeof Uint8Array.fromBase64 === "function";
/** Whether the platform encodes base64 itself. */
const NATIVE_TO = typeof Uint8Array.prototype.toBase64 === "function";
/** Whether Node's `Buffer` is there (Node.js, Deno, Bun). */
const BUFFER = typeof globalThis.Buffer === "function";

/** The base64 alphabet. */
const ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** A character's value, by char code; 255 where it is not in the alphabet. */
const VALUES = (() => {
  const table = new Uint8Array(128).fill(255);
  for (let index = 0; index < ALPHABET.length; index++) {
    table[ALPHABET.charCodeAt(index)] = index;
  }
  return table;
})();

/** Padded base64 of `bytes`, in plain code. */
export function encodeBase64(bytes: Uint8Array): string {
  let out = "";
  let index = 0;
  for (; index + 2 < bytes.length; index += 3) {
    const n = (bytes[index] << 16) | (bytes[index + 1] << 8) | bytes[index + 2];
    out +=
      ALPHABET[n >> 18] +
      ALPHABET[(n >> 12) & 63] +
      ALPHABET[(n >> 6) & 63] +
      ALPHABET[n & 63];
  }
  const rest = bytes.length - index;
  if (rest === 1) {
    const n = bytes[index] << 16;
    out += `${ALPHABET[n >> 18]}${ALPHABET[(n >> 12) & 63]}==`;
  } else if (rest === 2) {
    const n = (bytes[index] << 16) | (bytes[index + 1] << 8);
    out += `${ALPHABET[n >> 18]}${ALPHABET[(n >> 12) & 63]}${ALPHABET[(n >> 6) & 63]}=`;
  }
  return out;
}

/**
 * The bytes of base64 `text`, padded or not, in plain code. Throws a
 * `SyntaxError`, as the platform's decoder does, on a character outside the
 * alphabet or a length no encoding has.
 */
export function decodeBase64(text: string): Uint8Array {
  const end = text.endsWith("==")
    ? text.length - 2
    : text.endsWith("=")
      ? text.length - 1
      : text.length;
  if (end % 4 === 1) {
    throw new SyntaxError(
      "Invalid base64: its length is not one any encoding has",
    );
  }
  const out = new Uint8Array(Math.floor((end * 3) / 4));
  let bits = 0;
  let value = 0;
  let at = 0;
  for (let index = 0; index < end; index++) {
    const code = text.charCodeAt(index);
    const digit = code < 128 ? VALUES[code] : 255;
    if (digit === 255) {
      throw new SyntaxError(`Invalid base64: unexpected character at ${index}`);
    }
    value = (value << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (value >> bits) & 255;
    }
  }
  return out;
}

/** The bytes of base64 `text`. */
export function fromBase64(text: string): Uint8Array {
  if (NATIVE_FROM) return Uint8Array.fromBase64(text);
  if (BUFFER) {
    const buffer = globalThis.Buffer.from(text, "base64");
    return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  }
  return decodeBase64(text);
}

/** Padded base64 of `bytes`. */
export function toBase64(bytes: Uint8Array): string {
  if (NATIVE_TO) return bytes.toBase64();
  if (BUFFER) {
    return globalThis.Buffer.from(
      bytes.buffer,
      bytes.byteOffset,
      bytes.byteLength,
    ).toString("base64");
  }
  return encodeBase64(bytes);
}
