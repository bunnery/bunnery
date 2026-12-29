/**
 * The sending half of HPKE (RFC 9180), base mode, on WebCrypto: it runs in a
 * browser, Bun and Node. Two suites, which differ only in how the key is
 * agreed: MLKEM768-X25519 where the platform has ML-KEM, and
 * DHKEM(X25519, HKDF-SHA256) where it does not. Both then use HKDF-SHA256
 * and AES-256-GCM. The receiving half is `server/hpke.ts`; both are held to
 * the published test vectors.
 */
import type { Suite } from "./format";
import { concat, u16, utf8 } from "./bytes";
import { EncryptionUnsupportedError } from "./errors";
import { NONCE_BYTES, recordAad, recordNonce, SUITE } from "./format";
import { HYBRID_PUBLIC_BYTES } from "./keys";
import { sha3 } from "./sha3";

/** `"KEM"` and the id of DHKEM(X25519, HKDF-SHA256). */
export const DHKEM_ID = [0x4b, 0x45, 0x4d, 0x00, 0x20] as const;
/** AES-256's key and SHA-256's output, in bytes. */
export const HASH_BYTES = 32;
/** ML-KEM-768's public key, in bytes. */
const ML_KEM_PUBLIC_BYTES = 1184;

/** What a key schedule gives. */
export interface Schedule {
  /** The AES-256-GCM key. */
  readonly key: Uint8Array<ArrayBuffer>;
  /** The nonce each record's number is XORed into. */
  readonly baseNonce: Uint8Array<ArrayBuffer>;
  /** The secret other keys are exported from. */
  readonly exporterSecret: Uint8Array<ArrayBuffer>;
}

/** A one-time key pair; tests pass the RFC's, everyone else a fresh one. */
export interface EphemeralKeys {
  /** Its private half. */
  readonly privateKey: CryptoKey;
  /** Its public half. */
  readonly publicKey: CryptoKey;
}

/** What a key exchange gives the sender. */
export interface Encapsulated {
  /** How it was made. */
  readonly suite: Suite;
  /** The secret both sides share. */
  readonly shared: Uint8Array<ArrayBuffer>;
  /** What the receiver needs to find it. */
  readonly enc: Uint8Array<ArrayBuffer>;
}

/** The part of WebCrypto that older type declarations do not know. */
interface Encapsulation {
  /** Absent where the platform has no ML-KEM. */
  readonly encapsulateBits?: Bivariant<
    (
      algorithm: { name: string },
      key: CryptoKey,
    ) => Promise<{
      /** The secret both sides share. */
      sharedKey: ArrayBuffer;
      /** What the receiver needs to find it. */
      ciphertext: ArrayBuffer;
    }>
  >;
  /** `importKey`, with the format ML-KEM's public keys use. */
  readonly importKey: Bivariant<
    (
      format: string,
      key: Uint8Array<ArrayBuffer>,
      algorithm: { name: string },
      extractable: boolean,
      usages: readonly string[],
    ) => Promise<CryptoKey>
  >;
}

/**
 * `F` as a method's type, whose parameters are compared both ways: so that
 * `SubtleCrypto`, whose declarations name neither ML-KEM's members nor its
 * key formats, is an {@link Encapsulation} without being told so.
 */
export type Bivariant<F extends (...args: never[]) => void> = {
  /** The function. */
  // eslint-disable-next-line @typescript-eslint/method-signature-style -- a method's parameters are bivariant, which lets SubtleCrypto's overloads fit
  method(...args: Parameters<F>): ReturnType<F>;
}["method"];

const EMPTY = new Uint8Array(0);

/** `"HPKE"` and the ids of a suite's KEM, HKDF-SHA256 and AES-256-GCM. */
export function suiteId(suite: Suite): readonly number[] {
  const kem = suite === SUITE.hybrid ? [0x64, 0x7a] : [0x00, 0x20];
  return [0x48, 0x50, 0x4b, 0x45, ...kem, 0x00, 0x01, 0x00, 0x02];
}

/** The last step of the hybrid exchange, before its hash: both secrets, and what binds them. */
export function hybridInput(
  mlKemSecret: Uint8Array,
  x25519Secret: Uint8Array,
  ephemeral: Uint8Array,
  recipient: Uint8Array,
): Uint8Array<ArrayBuffer> {
  return concat(
    mlKemSecret,
    x25519Secret,
    ephemeral,
    recipient,
    utf8("\\.//^\\"),
  );
}

/** WebCrypto, or an error that says how to get it. */
export function subtle(): SubtleCrypto {
  // Absent on a platform without WebCrypto, whatever its declarations say.
  const platform: Crypto | undefined = globalThis.crypto;
  const found = platform?.subtle;
  if (found === undefined)
    throw new EncryptionUnsupportedError("insecure-context");
  return found;
}

/** HMAC-SHA256. An empty key is HMAC's all-zero one; some platforms refuse to import none. */
export async function hmac(
  key: Uint8Array<ArrayBuffer>,
  data: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const imported = await subtle().importKey(
    "raw",
    key.length === 0 ? new Uint8Array(HASH_BYTES) : key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await subtle().sign("HMAC", imported, data));
}

/** The RFC's labelled input: its version, the suite, the label, then `data`. */
export function labeled(
  suite: readonly number[],
  label: string,
  ...data: readonly Uint8Array[]
): Uint8Array<ArrayBuffer> {
  return concat(utf8("HPKE-v1"), new Uint8Array(suite), utf8(label), ...data);
}

/** The RFC's LabeledExpand input for its first block, the only one these suites need. */
export function labeledExpand(
  suite: readonly number[],
  label: string,
  info: Uint8Array,
  length: number,
): Uint8Array<ArrayBuffer> {
  return concat(u16(length), labeled(suite, label, info, new Uint8Array([1])));
}

/** The RFC's LabeledExtract. */
function extract(
  salt: Uint8Array<ArrayBuffer>,
  suite: readonly number[],
  label: string,
  ikm: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  return hmac(salt, labeled(suite, label, ikm));
}

/** The RFC's LabeledExpand, for up to one hash of output. */
async function expand(
  prk: Uint8Array<ArrayBuffer>,
  suite: readonly number[],
  label: string,
  info: Uint8Array,
  length = HASH_BYTES,
): Promise<Uint8Array<ArrayBuffer>> {
  return (await hmac(prk, labeledExpand(suite, label, info, length))).slice(
    0,
    length,
  );
}

/** The key schedule from the secret both sides share, under a {@link suiteId}. */
export async function schedule(
  shared: Uint8Array<ArrayBuffer>,
  suite: readonly number[],
  info: Uint8Array,
): Promise<Schedule> {
  const context = concat(
    new Uint8Array(1), // base mode
    await extract(EMPTY, suite, "psk_id_hash", EMPTY),
    await extract(EMPTY, suite, "info_hash", info),
  );
  const secret = await extract(shared, suite, "secret", EMPTY);
  return {
    key: await expand(secret, suite, "key", context),
    baseNonce: await expand(secret, suite, "base_nonce", context, NONCE_BYTES),
    exporterSecret: await expand(secret, suite, "exp", context),
  };
}

/**
 * WebCrypto's `generateKey` as it makes an X25519 key: always a pair.
 * Bun's declarations give a key or a pair for an algorithm they do not name.
 */
interface PairGenerator {
  /** `generateKey`, for a key pair's algorithm. */
  readonly generateKey: Bivariant<
    (
      algorithm: { name: string; namedCurve?: string },
      extractable: boolean,
      usages: readonly string[],
    ) => Promise<CryptoKeyPair>
  >;
}

/** A fresh X25519 pair, used for one message. */
async function ephemeralKeys(): Promise<EphemeralKeys> {
  const crypto: PairGenerator = subtle();
  try {
    return await crypto.generateKey({ name: "X25519" }, false, ["deriveBits"]);
  } catch (cause) {
    throw new EncryptionUnsupportedError("algorithm", { cause });
  }
}

/**
 * An X25519 exchange with `recipient`: the raw secret and the one-time public key.
 *
 * @throws {TypeError} for a public key that is not a usable point.
 */
async function x25519(
  recipient: Uint8Array<ArrayBuffer>,
  keys?: EphemeralKeys,
): Promise<
  [secret: Uint8Array<ArrayBuffer>, ephemeral: Uint8Array<ArrayBuffer>]
> {
  const pair = keys ?? (await ephemeralKeys());
  const ephemeral = new Uint8Array(
    await subtle().exportKey("raw", pair.publicKey),
  );
  let secret: Uint8Array<ArrayBuffer> | undefined;
  try {
    const algorithm = { name: "X25519" };
    secret = new Uint8Array(
      await subtle().deriveBits(
        {
          ...algorithm,
          public: await subtle().importKey(
            "raw",
            recipient,
            algorithm,
            false,
            [],
          ),
        },
        pair.privateKey,
        HASH_BYTES * 8,
      ),
    );
  } catch {
    // A platform may refuse a low-order point itself; the check below is for one that does not.
  }
  if (secret === undefined || secret.every((byte) => byte === 0))
    throw new TypeError("The public key is not a usable X25519 key");
  return [secret, ephemeral];
}

/**
 * DHKEM(X25519, HKDF-SHA256): the exchange without ML-KEM.
 *
 * @param recipient The server's X25519 public key.
 * @param keys      The one-time pair. Default: a fresh one, which every real
 *                  message must have.
 */
export async function encapsulateClassic(
  recipient: Uint8Array<ArrayBuffer>,
  keys?: EphemeralKeys,
): Promise<Encapsulated> {
  const [secret, enc] = await x25519(recipient, keys);
  const shared = await expand(
    await extract(EMPTY, DHKEM_ID, "eae_prk", secret),
    DHKEM_ID,
    "shared_secret",
    concat(enc, recipient),
  );
  return { suite: SUITE.classic, shared, enc };
}

/**
 * MLKEM768-X25519 (X-Wing), or `undefined` where the platform has no ML-KEM.
 * Only a missing algorithm gives `undefined`: any other failure is thrown, so
 * a damaged key never leads to weaker encryption.
 */
export async function encapsulateHybrid(
  recipient: Uint8Array<ArrayBuffer>,
): Promise<Encapsulated | undefined> {
  const crypto: Encapsulation = subtle();
  if (crypto.encapsulateBits === undefined) return undefined;
  const algorithm = { name: "ML-KEM-768" };
  let key: CryptoKey;
  try {
    key = await crypto.importKey(
      "raw-public",
      recipient.slice(0, ML_KEM_PUBLIC_BYTES),
      algorithm,
      false,
      ["encapsulateBits"],
    );
  } catch (error) {
    if (error instanceof Error && error.name === "NotSupportedError")
      return undefined;
    throw new TypeError("The public key is not a usable ML-KEM-768 key", {
      cause: error,
    });
  }
  const { sharedKey, ciphertext } = await crypto.encapsulateBits(
    algorithm,
    key,
  );
  const x25519Key = recipient.slice(ML_KEM_PUBLIC_BYTES);
  const [secret, ephemeral] = await x25519(x25519Key);
  return {
    suite: SUITE.hybrid,
    shared: sha3(
      hybridInput(new Uint8Array(sharedKey), secret, ephemeral, x25519Key),
    ),
    enc: concat(new Uint8Array(ciphertext), ephemeral),
  };
}

/**
 * Agrees a key with a public key's holder, with the best exchange the platform has.
 *
 * @throws {EncryptionUnsupportedError} `"post-quantum"` when `hybridOnly` and
 *   the platform has no ML-KEM.
 */
export async function encapsulate(
  publicKey: Uint8Array<ArrayBuffer>,
  hybridOnly = false,
): Promise<Encapsulated> {
  const hybrid = await encapsulateHybrid(
    publicKey.slice(0, HYBRID_PUBLIC_BYTES),
  );
  if (hybrid === undefined && hybridOnly)
    throw new EncryptionUnsupportedError("post-quantum");
  return hybrid ?? encapsulateClassic(publicKey.slice(HYBRID_PUBLIC_BYTES));
}

/** Seals `records`, the last one marked as such. */
export async function sealRecords(
  { key, baseNonce }: Schedule,
  records: readonly Uint8Array<ArrayBuffer>[],
): Promise<Uint8Array<ArrayBuffer>[]> {
  const imported = await subtle().importKey("raw", key, "AES-GCM", false, [
    "encrypt",
  ]);
  return Promise.all(
    records.map(
      async (record, index) =>
        new Uint8Array(
          await subtle().encrypt(
            {
              name: "AES-GCM",
              iv: recordNonce(baseNonce, index),
              additionalData: recordAad(index === records.length - 1),
            },
            imported,
            record,
          ),
        ),
    ),
  );
}
