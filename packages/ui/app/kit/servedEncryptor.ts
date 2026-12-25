/**
 * The served page's encryptor, for a UI whose server was given `encryption`:
 * an object with the two members a UI calls on an encryptor (`"~fetch"` for
 * its requests, `"~channel"` for a live socket), which loads
 * `@bunnery/encryption` and makes its `createEncryptor()` at the first
 * call. So the package is a chunk of its own, fetched only by a page that
 * encrypts, and the page starts as fast as a plain one. A failed load is
 * forgotten, so the next request tries again. Nothing runs at load.
 */
import type { MountOptions } from "../../lib/kit/browser/mount.ts";
import type { MountFetch } from "./mountFetch";

/** What a UI calls on an encryptor: a mount's `encryptor` option. */
export type ServedEncryptor = NonNullable<MountOptions["encryptor"]>;

/** A served config's `encryption`: the decryptor's public key, and its audience when it checks one. */
export interface ServedEncryption {
  /** The public key (`bxp1.…`) of the decryptor the API opens requests with. */
  publicKeys: string;
  /** The name that decryptor checks, when it checks one. */
  audience?: string;
}

/** The chunk with the encryptor and the request wrapper, loaded once; a failed load is tried again. */
let chunk: Promise<typeof import("./servedSend")> | undefined;
const loadChunk = () =>
  (chunk ??= import("./servedSend").catch((error: unknown) => {
    chunk = undefined;
    throw error;
  }));

/**
 * The encryptor for the served config's `encryption`, or `undefined` for
 * plain requests (unset, `null`, or a config from before the option).
 */
export function servedEncryptor(
  encryption: ServedEncryption | null | undefined,
): ServedEncryptor | undefined {
  if (encryption == null) return undefined;
  let made: ReturnType<typeof import("./servedSend").encryptorFor> | undefined;
  const load = async () =>
    (made ??= (await loadChunk()).encryptorFor(encryption));
  return {
    "~fetch": async (options) => (await load())["~fetch"](options),
    "~channel": async () => (await load())["~channel"](),
  };
}

/**
 * The API client's `fetch` for a page that encrypts: each request goes
 * through `encryptor`, and through `fetch` when one is given (tests pass
 * theirs). The code that wraps a request loads at the first one, in the
 * encryptor's chunk.
 */
export function servedFetch(
  encryptor: ServedEncryptor,
  fetch?: MountFetch,
): MountFetch {
  let made: MountFetch | undefined;
  return async (input, init) =>
    (made ??= (await loadChunk()).mountFetch({ fetch, encryptor }))(
      input,
      init,
    );
}

/**
 * Whether `value` is a served config's `encryption`: `null`, or
 * `{ publicKeys, audience? }`, each a non-empty string.
 */
export function isServedEncryptionOrNull(
  value: unknown,
): value is ServedEncryption | null {
  if (value === null) return true;
  if (typeof value !== "object" || Array.isArray(value)) return false;
  const { publicKeys, audience } = value as {
    publicKeys?: unknown;
    audience?: unknown;
  };
  return (
    typeof publicKeys === "string" &&
    publicKeys !== "" &&
    (audience === undefined ||
      (typeof audience === "string" && audience !== ""))
  );
}
