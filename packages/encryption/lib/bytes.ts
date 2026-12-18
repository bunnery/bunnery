/** Byte helpers that run in a browser and in Bun alike. */

const BASE64URL = /^[\w-]*$/;

/** Options for the platform's encoder and decoder: each reads only its own. */
const BASE64URL_OPTIONS = { alphabet: "base64url", omitPadding: true } as const;

/** The platform's base64 decoder, which browsers before 2025 lack. */
type Decoder = typeof Uint8Array & {
  fromBase64?: (
    text: string,
    options: typeof BASE64URL_OPTIONS,
  ) => Uint8Array<ArrayBuffer>;
};

/** The platform's base64 encoder, which browsers before 2025 lack. */
type Encoder = Uint8Array & {
  toBase64?: (options: typeof BASE64URL_OPTIONS) => string;
};

/** UTF-8 bytes of `text`. */
export function utf8(text: string): Uint8Array<ArrayBuffer> {
  // Copied for its type: the platform's says the buffer may be a shared one.
  return new Uint8Array(new TextEncoder().encode(text));
}

/** `parts` joined into one new array. */
export function concat(
  ...parts: readonly Uint8Array[]
): Uint8Array<ArrayBuffer> {
  let length = 0;
  for (const part of parts) length += part.length;
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** `value` as two big-endian bytes. */
export function u16(value: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array([value >>> 8, value & 0xff]);
}

/** `value` as four big-endian bytes. */
export function u32(value: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array([
    value >>> 24,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ]);
}

/**
 * Unpadded base64url. The platform's encoder where there is one (Bun, and
 * browsers since 2025); otherwise built in pieces, since a large array is too
 * many arguments for one call.
 */
export function toBase64Url(bytes: Uint8Array): string {
  const native: Encoder = bytes;
  if (native.toBase64) return native.toBase64(BASE64URL_OPTIONS);
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

/**
 * The bytes of unpadded base64url, or `undefined` when `text` is not exactly
 * that: another character, padding, an impossible length, or spare bits set
 * in the last character (so one message has one spelling).
 */
export function fromBase64Url(
  text: string,
): Uint8Array<ArrayBuffer> | undefined {
  const native: Decoder = Uint8Array;
  let out: Uint8Array<ArrayBuffer>;
  try {
    // The platform's decoder where there is one; it refuses any other
    // character, and an impossible length throws in both.
    if (native.fromBase64) out = native.fromBase64(text, BASE64URL_OPTIONS);
    else {
      if (!BASE64URL.test(text)) return undefined;
      out = Uint8Array.from(
        atob(text.replaceAll("-", "+").replaceAll("_", "/")),
        (char) => char.charCodeAt(0),
      );
    }
  } catch {
    return undefined;
  }
  // The platform's decoder skips spaces and takes padding: either leaves
  // fewer bytes than the text's length promises.
  if (out.length !== (text.length * 3) >> 2) return undefined;
  // Only the last, partial group can hold spare bits.
  const tail = out.subarray(out.length - (out.length % 3));
  return toBase64Url(tail) === text.slice(text.length - (text.length % 4))
    ? out
    : undefined;
}
