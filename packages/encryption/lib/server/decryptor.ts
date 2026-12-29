/** The decrypting half: the server's key ring and what opens with it. */
import type { JsonValue } from "../json";
import type { ParsedKey } from "../keys";
import type {
  ChannelAddress,
  ChannelSession,
  KeyLoader,
  KeySource,
  PurposeOptions,
} from "../types";
import type { RecipientKey } from "./hpke";
import type { Suite } from "../format";
import { concat, fromBase64Url } from "../bytes";
import { DecryptionError } from "../errors";
import {
  checkAudience,
  checkPurpose,
  decodeValue,
  infoOf,
  readMessage,
  SUITE,
} from "../format";
import { formatKey, parseKeys, PRIVATE_PREFIX, PUBLIC_PREFIX } from "../keys";
import { acceptHello } from "./channel";
import { openRecords, recipientKey, setupReceiver } from "./hpke";

/** A message with an unknown key id reloads a `keys` function at most once per this many ms. */
const RELOAD_MS = 10_000;
/** After a first load that failed, the next one waits this many ms. */
const RETRY_MS = 1000;
/** A `keys` function that has not answered after this many ms has failed. */
const LOAD_TIMEOUT_MS = 10_000;

/** Options for {@link createDecryptor}. */
export interface DecryptorOptions {
  /**
   * The private keys, `bxk1.…`: one string (several separated by commas or
   * white space, as an environment variable holds them), a list, or a
   * function that loads them, from a secret manager for example. The first
   * is the current key; the others only open what was encrypted before a
   * rotation.
   *
   * A function is called on the first use, and again when a message names a
   * key it did not return, at most once every 10 seconds. One that has not
   * answered after 10 seconds counts as failed.
   */
  keys: KeySource;
  /** The same name as the encryptor's `audience`. Default: none. */
  audience?: string;
  /**
   * Refuse a message encrypted with X25519 alone, which is what a browser
   * without ML-KEM sends, with the code `POST_QUANTUM_REQUIRED`. Turn it on
   * when `stats()` shows that all your visitors' browsers have ML-KEM.
   * Default: `false`, and both kinds are decrypted.
   */
  requirePostQuantum?: boolean;
}

/** How much one key has been used since the decryptor was created. */
export interface KeyUsage {
  /** The key's id. */
  readonly id: string;
  /** Whether it is the current key: the first in the ring. */
  readonly current: boolean;
  /** How many messages it opened. */
  readonly opened: number;
  /** How many of those had post-quantum protection: ML-KEM-768 with X25519. */
  readonly postQuantum: number;
  /** When it last opened one, in epoch milliseconds; `undefined` for never. */
  readonly lastOpenedAt: number | undefined;
}

/** Decrypts with the server's private keys; see {@link createDecryptor}. */
export interface Decryptor {
  /**
   * Decrypts one value made by an encryptor's `encrypt()`, for the same
   * `purpose`: a JSON value, or the bytes that were encrypted as a
   * `Uint8Array`. Whoever holds the public key can encrypt any of them, so
   * its shape is the sender's: validate it, or use `encrypted()`, which does
   * both.
   *
   * @throws {DecryptionError} when it cannot be decrypted, with a `code`.
   */
  decrypt: (
    value: string,
    options: PurposeOptions,
  ) => Promise<JsonValue | Uint8Array<ArrayBuffer>>;
  /**
   * How much each key has been used by this process: an old key whose
   * `lastOpenedAt` has stopped moving can be dropped. Empty until a `keys`
   * function has answered.
   */
  stats: () => readonly KeyUsage[];
  /**
   * For a channel of `@bunnery/common`, given this decryptor as its
   * `decryptor` option: opens a client's hello, to the connection's keys, or to
   * the code it is refused with. Nothing for an app to call.
   */
  readonly "~channel": (
    hello: Uint8Array,
    address: ChannelAddress,
  ) => Promise<ChannelSession | string>;
}

/** A message, opened, and what seals the reply to it. */
export interface OpenedMessage {
  /** What it held. */
  readonly content: Uint8Array<ArrayBuffer>;
  /** How its key was agreed. */
  readonly suite: Suite;
  /** Its encapsulated key. */
  readonly enc: Uint8Array<ArrayBuffer>;
  /** The secret the reply's key is exported from. */
  readonly exporterSecret: Uint8Array<ArrayBuffer>;
}

/** What the HTTP half needs of a decryptor, and nobody else has. */
export interface DecryptorInternals {
  /** Opens a message, whatever its content is. */
  readonly open: (message: Uint8Array<ArrayBuffer>) => Promise<OpenedMessage>;
  /** The current key's public half, as text. A `keys` function is asked again, at most once every 10 seconds. */
  readonly publicKey: () => Promise<string>;
}

/** Each decryptor's {@link DecryptorInternals}. */
const INTERNALS = new WeakMap<Decryptor, DecryptorInternals>();

/**
 * The internals of `decryptor`, for the function `caller`.
 *
 * @throws {TypeError} for anything `createDecryptor()` did not return.
 */
export function internalsOf(
  decryptor: Decryptor,
  caller: string,
): DecryptorInternals {
  const internals = INTERNALS.get(decryptor);
  if (internals === undefined)
    throw new TypeError(`${caller}() takes what createDecryptor() returns`);
  return internals;
}

/** One key of the ring, and its use. */
interface RingKey extends RecipientKey {
  /** Its id. */
  readonly id: string;
}

/** A key's counters, kept by id across reloads of the ring. */
interface Usage {
  /** Messages opened. */
  opened: number;
  /** Those with post-quantum protection. */
  postQuantum: number;
  /** The last one's time, epoch ms. */
  lastOpenedAt: number | undefined;
}

/** What `from` answers, or an error once it has taken too long. */
async function answerOf<T>(from: () => T | PromiseLike<T>): Promise<T> {
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(
    () => late.reject(new Error("The keys function did not answer in 10 s")),
    LOAD_TIMEOUT_MS,
  );
  try {
    return await Promise.race([from(), late.promise]);
  } finally {
    clearTimeout(timer);
  }
}

/** The ring of `keys`, ready to use. */
function ringOf(keys: readonly ParsedKey[]): ReadonlyMap<string, RingKey> {
  return new Map(
    keys.map(({ id, bytes }) => [id, { id, ...recipientKey(bytes) }]),
  );
}

/**
 * Creates a decryptor from the server's private keys.
 *
 * ```ts
 * const decryptor = createDecryptor({ keys: process.env.ENCRYPTION_PRIVATE_KEYS! });
 * const card = await decryptor.decrypt(req.body.card, { purpose: "card" });
 * ```
 *
 * @throws {TypeError} for no key, a malformed one, a public one, or an id
 *   used twice, or a `requirePostQuantum` that is not a boolean. A `keys`
 *   function's are thrown by the call that loads them.
 */
export function createDecryptor(options: DecryptorOptions): Decryptor {
  const audience = checkAudience(options.audience);
  const { keys, requirePostQuantum = false } = options;
  // An environment variable's "true" must not quietly mean false.
  if (typeof requirePostQuantum !== "boolean")
    throw new TypeError("requirePostQuantum must be true or false");
  const read = (source: string | readonly string[]) =>
    ringOf(parseKeys(source, PRIVATE_PREFIX));
  const usage = new Map<string, Usage>();
  // Keys given as text are read now, so a wrong one fails at start-up.
  let ring = typeof keys === "function" ? undefined : read(keys);
  let loading: Promise<ReadonlyMap<string, RingKey>> | undefined;
  let loadedAt = Number.NEGATIVE_INFINITY;
  /** Throws why the last load failed; `undefined` when it did not. */
  let failure: (() => never) | undefined;

  /**
   * Loads the ring with `from`, one load at a time. Within `pause` ms of the
   * last load its outcome stands, so messages cannot flood the key source.
   */
  const load = async (
    from: KeyLoader,
    pause: number,
  ): Promise<ReadonlyMap<string, RingKey> | undefined> => {
    if (loading === undefined && performance.now() - loadedAt < pause) {
      if (failure !== undefined) failure();
      return ring;
    }
    // `finally` on the promise: inside the function, one that throws at once
    // would clear `loading` before it is set.
    loading ??= (async () => {
      try {
        ring = read(await answerOf(from));
        failure = undefined;
        return ring;
      } catch (cause) {
        failure = () => {
          throw cause;
        };
        throw cause;
      }
    })().finally(() => {
      loading = undefined;
      loadedAt = performance.now();
    });
    return loading;
  };

  /** The key `id`, from a reloaded ring when the current one has none. */
  const keyFor = async (id: string): Promise<RingKey> => {
    // The first load's failure is the server's error, not the message's.
    if (typeof keys === "function") ring ??= await load(keys, RETRY_MS);
    const known = ring?.get(id);
    if (known !== undefined) return known;
    if (typeof keys === "function") {
      try {
        const reloaded = (await load(keys, RELOAD_MS))?.get(id);
        if (reloaded !== undefined) return reloaded;
      } catch (cause) {
        // The keys in hand still work: only this message has none.
        throw new DecryptionError("UNKNOWN_KEY", { cause });
      }
    }
    throw new DecryptionError("UNKNOWN_KEY");
  };

  const open: DecryptorInternals["open"] = async (message) => {
    const header = readMessage(message);
    const { suite, enc } = header;
    const hybrid = suite === SUITE.hybrid;
    if (requirePostQuantum && !hybrid)
      throw new DecryptionError("POST_QUANTUM_REQUIRED");
    const key = await keyFor(header.keyId);
    const agreed = await setupReceiver(
      key,
      suite,
      enc,
      infoOf(header.prefix, audience),
    );
    const content = openRecords(agreed, header.records);
    const used = usage.get(key.id) ?? {
      opened: 0,
      postQuantum: 0,
      lastOpenedAt: undefined,
    };
    used.opened++;
    if (hybrid) used.postQuantum++;
    used.lastOpenedAt = Date.now();
    usage.set(key.id, used);
    return {
      content,
      suite,
      // Copied: a view would keep the whole message in memory until the reply.
      enc: enc.slice(),
      exporterSecret: agreed.exporterSecret,
    };
  };

  const publicKey = async (): Promise<string> => {
    if (typeof keys === "function")
      try {
        await load(keys, RELOAD_MS);
      } catch (cause) {
        // The keys in hand still work.
        if (ring === undefined) throw cause;
      }
    // A ring is never empty: no key at all is refused as it is read.
    const [{ id, hybrid, classic }] = ring!.values();
    return formatKey(
      PUBLIC_PREFIX,
      id,
      concat(hybrid.publicKey, classic.publicKey),
    );
  };

  const decryptor: Decryptor = {
    async decrypt(value, purposeOptions) {
      const purpose = checkPurpose(purposeOptions);
      const message =
        typeof value === "string" ? fromBase64Url(value) : undefined;
      if (message === undefined) throw new DecryptionError("MALFORMED");
      return decodeValue((await open(message)).content, purpose);
    },
    stats() {
      return [...(ring?.keys() ?? [])].map((id, index) => ({
        id,
        current: index === 0,
        opened: usage.get(id)?.opened ?? 0,
        postQuantum: usage.get(id)?.postQuantum ?? 0,
        lastOpenedAt: usage.get(id)?.lastOpenedAt,
      }));
    },
    "~channel": (hello, address) => acceptHello(open, hello, address),
  };
  INTERNALS.set(decryptor, { open, publicKey });
  return decryptor;
}
