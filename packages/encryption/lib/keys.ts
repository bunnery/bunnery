/**
 * Keys in their text form, `bxk1.<id>.<base64url>` for a private key and
 * `bxp1.<id>.<base64url>` for a public one: the key's bytes, then a checksum,
 * so that a key damaged by a copy is refused instead of encrypting values
 * nobody can open. The two prefixes differ so that a
 * private key given to a frontend is refused by name, and so that a secret
 * scanner can match `bxk1.`.
 */
import { concat, fromBase64Url, toBase64Url, u32, utf8 } from "./bytes";

/** A private key's prefix. */
export const PRIVATE_PREFIX = "bxk1";
/** A public key's prefix. */
export const PUBLIC_PREFIX = "bxp1";
/** A private key's length, in bytes: one secret, from which both suites' keys are derived. */
const PRIVATE_BYTES = 32;
/** The hybrid suite's public key, in bytes: ML-KEM-768's 1184, then X25519's 32. */
export const HYBRID_PUBLIC_BYTES = 1216;
/** A public key's length, in bytes: the hybrid suite's, then the classic suite's X25519 one. */
const PUBLIC_BYTES = HYBRID_PUBLIC_BYTES + 32;

/** A key id: 1 to 32 letters, digits, `_` or `-`. */
const KEY_ID = /^[\w-]{1,32}$/;

/** A checksum's length, in bytes. */
const CHECK_BYTES = 4;

/** Where a key comes from. */
const HELP = "`bunx @bunnery/encryption keygen` makes a pair";

/** A key read from its text form. */
export interface ParsedKey {
  /** Its id, which each message names in clear. */
  readonly id: string;
  /** Its bytes: 32 for a private key, 1248 for a public one. */
  readonly bytes: Uint8Array<ArrayBuffer>;
}

/** Whether `id` can name a key. */
export function isKeyId(id: string): boolean {
  return KEY_ID.test(id);
}

/** The CRC-32 of a key and the text before it: for accidents, not for attackers. */
function checksum(
  prefix: string,
  id: string,
  bytes: Uint8Array,
): Uint8Array<ArrayBuffer> {
  let crc = -1;
  for (const byte of concat(utf8(`${prefix}.${id}.`), bytes)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++)
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return u32(~crc >>> 0);
}

/** A key's text form. */
export function formatKey(
  prefix: typeof PRIVATE_PREFIX | typeof PUBLIC_PREFIX,
  id: string,
  bytes: Uint8Array,
): string {
  return `${prefix}.${id}.${toBase64Url(concat(bytes, checksum(prefix, id, bytes)))}`;
}

/** One key of the `expected` kind. No error repeats the text: it may be a secret. */
function parseKey(
  text: string,
  expected: typeof PRIVATE_PREFIX | typeof PUBLIC_PREFIX,
): ParsedKey {
  const [prefix, id = "", encoded = "", ...rest] = text.split(".");
  // The one mistake worth a message of its own: it ships the secret to every browser.
  if (prefix === PRIVATE_PREFIX && expected === PUBLIC_PREFIX)
    throw new TypeError(
      "A private key (bxk1.…) was given where a public key belongs (bxp1.…). If it has reached a browser, replace it",
    );
  const size = expected === PRIVATE_PREFIX ? PRIVATE_BYTES : PUBLIC_BYTES;
  const decoded = fromBase64Url(encoded);
  if (
    prefix !== expected ||
    rest.length > 0 ||
    !isKeyId(id) ||
    decoded?.length !== size + CHECK_BYTES
  )
    throw new TypeError(
      `A key here is "${expected}.<id>.<base64url>"; ${HELP}`,
    );
  const bytes = decoded.slice(0, size);
  if (String(checksum(prefix, id, bytes)) !== String(decoded.slice(size)))
    throw new TypeError("A key here is damaged: copy it again from its source");
  return { id, bytes };
}

/**
 * Every key of `source`, in order: a string may hold several, separated by
 * commas or white space, as one environment variable does. The first is the
 * current key.
 *
 * @throws {TypeError} for no key, a malformed one, one of the other kind, or
 *   an id used twice.
 */
export function parseKeys(
  source: string | readonly string[],
  expected: typeof PRIVATE_PREFIX | typeof PUBLIC_PREFIX,
): readonly [ParsedKey, ...ParsedKey[]] {
  // An unset environment variable is no key, whatever the types say.
  const keys = [source ?? []]
    .flat()
    .join()
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((text) => parseKey(text, expected));
  const [first, ...others] = keys;
  if (first === undefined) throw new TypeError(`No key was given; ${HELP}`);
  if (new Set(keys.map(({ id }) => id)).size < keys.length)
    throw new TypeError("Two keys have the same id");
  return [first, ...others];
}
