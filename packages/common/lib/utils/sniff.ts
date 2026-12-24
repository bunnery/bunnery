/**
 * The file type of an upload's bytes (`detectFileType`), answered here for
 * the formats uploads mostly carry and by `file-type` for every other.
 *
 * JPEG, GIF, WebP and PNG are recognised synchronously, with the answers
 * `file-type` 22 gives for them, so an app whose uploads are photos never
 * loads it (about 20 MB once used) and a file costs no parser. Anything this cannot
 * decide as `file-type` would — another format, a JPEG-LS file, an animated
 * PNG, a PNG whose chunks it would have to skip past the end, a RIFF header
 * another `file-type` rule might claim first — goes to `file-type`.
 */
import type { FileTypeResult } from "file-type";
import { loadFileType } from "./lazyDeps";

/** The most chunks `file-type` reads in a PNG before it stops looking. */
const PNG_MAX_CHUNKS = 512;

/** Big-endian `IHDR`, `IDAT` and `acTL`, as PNG chunk type codes. */
const IHDR = 0x49484452;
const IDAT = 0x49444154;
const ACTL = 0x6163544c;

/**
 * `file-type` rules tested before its WebP rule that read bytes 4 to 7, as
 * big-endian codes: `free`, `mdat`, `moov`, `wide` (QuickTime) and `ftyp`
 * (ISO media). A RIFF header with one of them there is left to `file-type`.
 */
const EARLIER_AT_4 = new Set([
  0x66726565, 0x6d646174, 0x6d6f6f76, 0x77696465, 0x66747970,
]);

/** The big-endian 32-bit value at `offset` (the caller checks the length). */
function uint32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  );
}

/**
 * Whether `bytes` are a PNG `file-type` would call `image/png`: its
 * signature, a 13-byte `IHDR` first (and no other `IHDR` of another size),
 * and an `IDAT` reached within 512 chunks without an `acTL` (an animated
 * PNG), every chunk before it whole in the buffer.
 */
function isStillPng(bytes: Uint8Array): boolean {
  let offset = 8;
  for (let chunks = 1; chunks <= PNG_MAX_CHUNKS; chunks++) {
    if (offset + 8 > bytes.length) {
      return false;
    }
    const length = uint32(bytes, offset);
    const type = uint32(bytes, offset + 4);
    if (length > 0x7fffffff) {
      // file-type reads the length as signed, and refuses a negative one.
      return false;
    }
    if ((chunks === 1 && type !== IHDR) || (type === IHDR && length !== 13)) {
      // file-type refuses a PNG that does not open with its image header,
      // and any image header that is not 13 bytes.
      return false;
    }
    if (type === IDAT) {
      return true;
    }
    if (type === ACTL) {
      return false;
    }
    // The chunk's data and CRC, which must fit in what was received.
    offset += 12 + length;
    if (offset > bytes.length) {
      return false;
    }
  }
  return false;
}

/**
 * The type of `bytes` when it is a JPEG, GIF, WebP or still PNG, as
 * `file-type` 22 would answer; `undefined` when only `file-type` can say.
 * Each answer is a fresh object, as `file-type`'s are.
 */
export function sniffCommonType(bytes: Uint8Array): FileTypeResult | undefined {
  if (bytes.length < 3) {
    return undefined;
  }
  const first = bytes[0]!;
  if (first === 0xff) {
    // JPEG: FF D8 FF, but FF D8 FF F7 is JPEG-LS (`image/jls`).
    return bytes[1] === 0xd8 && bytes[2] === 0xff && bytes[3] !== 0xf7
      ? { ext: "jpg", mime: "image/jpeg" }
      : undefined;
  }
  if (first === 0x47) {
    // GIF: "GIF". No rule file-type tests first claims a G.
    return bytes[1] === 0x49 && bytes[2] === 0x46
      ? { ext: "gif", mime: "image/gif" }
      : undefined;
  }
  if (first === 0x89) {
    return bytes.length >= 8 &&
      uint32(bytes, 0) === 0x89504e47 &&
      uint32(bytes, 4) === 0x0d0a1a0a &&
      isStillPng(bytes)
      ? { ext: "png", mime: "image/png" }
      : undefined;
  }
  if (first === 0x52) {
    // WebP: "RIFF", a size, "WEBP".
    return bytes.length >= 12 &&
      uint32(bytes, 0) === 0x52494646 &&
      uint32(bytes, 8) === 0x57454250 &&
      !EARLIER_AT_4.has(uint32(bytes, 4))
      ? { ext: "webp", mime: "image/webp" }
      : undefined;
  }
  return undefined;
}

/** The type of an upload's `bytes`: {@link sniffCommonType}'s, else `file-type`'s. */
export async function detectBufferType(
  bytes: Uint8Array,
): Promise<FileTypeResult | undefined> {
  return (
    sniffCommonType(bytes) ?? (await loadFileType().fileTypeFromBuffer(bytes))
  );
}
