/**
 * The receiving half of HPKE (RFC 9180), base mode, on `node:crypto`, which
 * is several times faster on a small message than WebCrypto. ML-KEM's part is
 * WebCrypto's: `node:crypto` has none in Bun. The same suites as
 * `../hpke.ts`; both are held to the published test vectors.
 */
import type { KeyObject } from "node:crypto";
import type { Suite } from "../format";
import type { Bivariant, Schedule } from "../hpke";
import { Buffer } from "node:buffer";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
} from "node:crypto";
import { concat, utf8 } from "../bytes";
import { DecryptionError } from "../errors";
import {
  NONCE_BYTES,
  recordAad,
  recordNonce,
  SUITE,
  TAG_BYTES,
} from "../format";
import {
  DHKEM_ID,
  HASH_BYTES,
  hybridInput,
  labeled,
  labeledExpand,
  suiteId,
} from "../hpke";

/** The DER around an X25519 private key's 32 bytes (PKCS #8, RFC 8410). */
const X25519_PKCS8 = Buffer.from("302e020100300506032b656e04220420", "hex");
/** The DER around an ML-KEM-768 private key's 64-byte seed (PKCS #8, RFC 9935). */
const ML_KEM_PKCS8 = Buffer.from(
  "3054020100300b060960864801650304040204428040",
  "hex",
);
/** ML-KEM-768's seed, public key and ciphertext, in bytes. */
const ML_KEM = { seed: 64, publicKey: 1184, ciphertext: 1088 } as const;

const EMPTY = new Uint8Array(0);

/** An X25519 private key, ready to use. */
export interface X25519Key {
  /** The private key. */
  readonly privateKey: KeyObject;
  /** Its public key's 32 bytes. */
  readonly publicKey: Uint8Array<ArrayBuffer>;
}

/** An MLKEM768-X25519 private key, ready to use. */
export interface HybridKey {
  /** Its X25519 half. */
  readonly x25519: X25519Key;
  /** Its ML-KEM-768 half's 64-byte seed. */
  readonly seed: Uint8Array<ArrayBuffer>;
  /** Its public key's 1216 bytes: ML-KEM-768's, then X25519's. */
  readonly publicKey: Uint8Array<ArrayBuffer>;
}

/** A private key, ready to use with either suite. */
export interface RecipientKey {
  /** For messages from a browser without ML-KEM. */
  readonly classic: X25519Key;
  /** For the others. */
  readonly hybrid: HybridKey;
}

/** The part of WebCrypto that older type declarations do not know. */
interface Decapsulation {
  /** `importKey`, with the format ML-KEM's private keys use. */
  readonly importKey: Bivariant<
    (
      format: string,
      key: Uint8Array<ArrayBuffer>,
      algorithm: { name: string },
      extractable: boolean,
      usages: readonly string[],
    ) => Promise<CryptoKey>
  >;
  /**
   * Finds the secret a ciphertext carries; another secret for a wrong one.
   * Absent from older declarations, and from a Bun without ML-KEM.
   */
  readonly decapsulateBits?: Bivariant<
    (
      algorithm: { name: string },
      key: CryptoKey,
      ciphertext: Uint8Array<ArrayBuffer>,
    ) => Promise<ArrayBuffer>
  >;
}

/** A copy of `bytes` in memory of its own. */
function copy(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes);
}

/** A private key from the DER around its bytes. */
function privateKeyOf(prefix: Buffer, bytes: Uint8Array): KeyObject {
  return createPrivateKey({
    key: Buffer.concat([prefix, bytes]),
    format: "der",
    type: "pkcs8",
  });
}

/** The end of a key's public half in DER, where its `length` bytes are. */
function publicBytes(key: KeyObject, length: number): Uint8Array<ArrayBuffer> {
  const der = createPublicKey(key).export({ format: "der", type: "spki" });
  return copy(der.subarray(der.length - length));
}

/** The pair of an X25519 private key's 32 bytes. */
export function x25519Key(bytes: Uint8Array): X25519Key {
  const privateKey = privateKeyOf(X25519_PKCS8, bytes);
  return { privateKey, publicKey: publicBytes(privateKey, 32) };
}

/** The pair of an MLKEM768-X25519 private key's 32 bytes. */
export function hybridKey(bytes: Uint8Array): HybridKey {
  const expanded = copy(
    createHash("shake256", { outputLength: ML_KEM.seed + 32 })
      .update(bytes)
      .digest(),
  );
  const seed = expanded.slice(0, ML_KEM.seed);
  const x25519 = x25519Key(expanded.subarray(ML_KEM.seed));
  const mlKemPublic = publicBytes(
    privateKeyOf(ML_KEM_PKCS8, seed),
    ML_KEM.publicKey,
  );
  return { x25519, seed, publicKey: concat(mlKemPublic, x25519.publicKey) };
}

/**
 * Both suites' keys from one 32-byte secret. Each is derived under its own
 * label, so neither suite's key is ever used in the other.
 */
export function recipientKey(secret: Uint8Array): RecipientKey {
  return {
    classic: x25519Key(hmac(secret, utf8("bunnery/encryption/1 x25519"))),
    hybrid: hybridKey(
      hmac(secret, utf8("bunnery/encryption/1 mlkem768-x25519")),
    ),
  };
}

/** HMAC-SHA256. */
export function hmac(
  key: Uint8Array,
  data: Uint8Array,
): Uint8Array<ArrayBuffer> {
  return copy(createHmac("sha256", key).update(data).digest());
}

/** The RFC's LabeledExtract. */
function extract(
  salt: Uint8Array,
  suite: readonly number[],
  label: string,
  ikm: Uint8Array,
): Uint8Array<ArrayBuffer> {
  return hmac(salt, labeled(suite, label, ikm));
}

/** The RFC's LabeledExpand, for up to one hash of output: all this suite asks for. */
function expand(
  prk: Uint8Array,
  suite: readonly number[],
  label: string,
  info: Uint8Array,
  length: number,
): Uint8Array<ArrayBuffer> {
  return hmac(prk, labeledExpand(suite, label, info, length)).slice(0, length);
}

/** A secret for another use, bound to this message: the RFC's Export, up to one hash long. */
export function exportSecret(
  { exporterSecret }: Pick<Schedule, "exporterSecret">,
  suite: readonly number[],
  context: Uint8Array,
  length: number = HASH_BYTES,
): Uint8Array<ArrayBuffer> {
  return expand(exporterSecret, suite, "sec", context, length);
}

/**
 * The X25519 secret shared with the sender's one-time key.
 *
 * @throws {DecryptionError} `DECRYPTION_FAILED` for a point that gives an
 *   all-zero secret, which anyone could compute (RFC 9180 §7.1.4).
 */
function agree(key: X25519Key, ephemeral: Uint8Array): Uint8Array {
  let secret: Uint8Array | undefined;
  try {
    secret = diffieHellman({
      privateKey: key.privateKey,
      publicKey: createPublicKey({
        key: {
          kty: "OKP",
          crv: "X25519",
          x: Buffer.from(ephemeral).toString("base64url"),
        },
        format: "jwk",
      }),
    });
  } catch {
    // The platform refused the point; the check below is for one that does not.
  }
  if (secret === undefined || secret.every((byte) => byte === 0))
    throw new DecryptionError("DECRYPTION_FAILED");
  return secret;
}

/** The secret of a DHKEM(X25519, HKDF-SHA256) exchange. */
export function decapsulateClassic(
  key: X25519Key,
  enc: Uint8Array,
): Uint8Array<ArrayBuffer> {
  return expand(
    extract(EMPTY, DHKEM_ID, "eae_prk", agree(key, enc)),
    DHKEM_ID,
    "shared_secret",
    concat(enc, key.publicKey),
    HASH_BYTES,
  );
}

/**
 * The secret of an MLKEM768-X25519 exchange. ML-KEM answers a wrong
 * ciphertext with another secret rather than an error, so a changed message
 * fails later, when its first record does not open.
 */
export async function decapsulateHybrid(
  key: HybridKey,
  enc: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  const ephemeral = enc.subarray(ML_KEM.ciphertext);
  const secret = agree(key.x25519, ephemeral);
  const crypto: Decapsulation = globalThis.crypto.subtle;
  const algorithm = { name: "ML-KEM-768" };
  // A Bun without it throws here, as calling it always did.
  const mlKemSecret = await crypto.decapsulateBits!(
    algorithm,
    await crypto.importKey("raw-seed", key.seed, algorithm, false, [
      "decapsulateBits",
    ]),
    copy(enc.subarray(0, ML_KEM.ciphertext)),
  );
  return copy(
    createHash("sha3-256")
      .update(
        hybridInput(
          new Uint8Array(mlKemSecret),
          secret,
          ephemeral,
          key.x25519.publicKey,
        ),
      )
      .digest(),
  );
}

/** The key schedule from the secret both sides share, under a `suiteId()`. */
export function schedule(
  shared: Uint8Array,
  suite: readonly number[],
  info: Uint8Array,
): Schedule {
  const context = concat(
    new Uint8Array(1), // base mode
    extract(EMPTY, suite, "psk_id_hash", EMPTY),
    extract(EMPTY, suite, "info_hash", info),
  );
  const secret = extract(shared, suite, "secret", EMPTY);
  return {
    key: expand(secret, suite, "key", context, HASH_BYTES),
    baseNonce: expand(secret, suite, "base_nonce", context, NONCE_BYTES),
    exporterSecret: expand(secret, suite, "exp", context, HASH_BYTES),
  };
}

/** The key schedule of a message sent to `key` with the encapsulated key `enc`. */
export async function setupReceiver(
  key: RecipientKey,
  suite: Suite,
  enc: Uint8Array,
  info: Uint8Array,
): Promise<Schedule> {
  const shared =
    suite === SUITE.hybrid
      ? await decapsulateHybrid(key.hybrid, enc)
      : decapsulateClassic(key.classic, enc);
  return schedule(shared, suiteId(suite), info);
}

/** Opens one AES-256-GCM ciphertext, its tag last; throws when anything was changed. */
export function openAead(
  key: Uint8Array,
  nonce: Uint8Array,
  aad: Uint8Array,
  sealed: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const decipher = createDecipheriv("aes-256-gcm", key, nonce, {
    authTagLength: TAG_BYTES,
  });
  decipher.setAAD(aad);
  decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
  const opened = decipher.update(sealed.subarray(0, sealed.length - TAG_BYTES));
  // Checks the tag: nothing is returned before it passes.
  decipher.final();
  return copy(opened);
}

/** Seals one AES-256-GCM ciphertext, its tag last. */
export function sealAead(
  key: Uint8Array,
  nonce: Uint8Array,
  aad: Uint8Array,
  content: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const cipher = createCipheriv("aes-256-gcm", key, nonce, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(aad);
  return concat(cipher.update(content), cipher.final(), cipher.getAuthTag());
}

/**
 * Opens a message's records, in order and whole.
 *
 * @throws {DecryptionError} `DECRYPTION_FAILED` when any record was changed,
 *   moved or removed.
 */
export function openRecords(
  { key, baseNonce }: Schedule,
  records: readonly Uint8Array[],
): Uint8Array<ArrayBuffer> {
  let length = 0;
  for (const record of records) length += record.length - TAG_BYTES;
  // Written in place: a second copy of an upload would be as large as it is.
  const content = new Uint8Array(length);
  try {
    let at = 0;
    for (const [index, record] of records.entries()) {
      const opened = openAead(
        key,
        recordNonce(baseNonce, index),
        recordAad(index === records.length - 1),
        record,
      );
      content.set(opened, at);
      at += opened.length;
    }
    return content;
  } catch {
    // The platform's error is left out: every failure must look the same.
    throw new DecryptionError("DECRYPTION_FAILED");
  }
}
