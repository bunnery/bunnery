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
import type { ServedEncryption } from "./servedEncryption";

/** What a UI calls on an encryptor: a mount's `encryptor` option. */
export type ServedEncryptor = NonNullable<MountOptions["encryptor"]>;

/** What the on-demand chunk holds: the encryptor's maker and the request wrapper. */
export type ServedChunk = typeof import("./servedSend");

/** The chunk with the encryptor and the request wrapper, loaded once; a failed load is tried again. */
let chunk: Promise<ServedChunk> | undefined;
const loadChunk = (): Promise<ServedChunk> =>
  (chunk ??= import("./servedSend").catch((error: unknown) => {
    chunk = undefined;
    throw error;
  }));

/**
 * The encryptor for the served config's `encryption`, or `undefined` for
 * plain requests (unset, `null`, or a config from before the option).
 * Nothing is sent until the chunk has loaded and made the encryptor: a
 * failed load fails the request, and is tried again at the next.
 *
 * @param encryption The served config's `encryption`.
 * @param loadSend Loads the chunk (tests replace it). Default: the on-demand chunk.
 */
export function servedEncryptor(
  encryption: ServedEncryption | null | undefined,
  loadSend: () => Promise<ServedChunk> = loadChunk,
): ServedEncryptor | undefined {
  if (encryption == null) return undefined;
  let made: ReturnType<ServedChunk["encryptorFor"]> | undefined;
  const load = async () =>
    (made ??= (await loadSend()).encryptorFor(encryption));
  return {
    "~fetch": async (options) => (await load())["~fetch"](options),
    "~channel": async () => (await load())["~channel"](),
  };
}

/**
 * The API client's `fetch` for a page that encrypts: each request goes
 * through `encryptor`, and through `fetch` when one is given (tests pass
 * theirs). The code that wraps a request loads at the first one, in the
 * encryptor's chunk; a failed load fails the request, never sends it plain.
 *
 * @param encryptor What {@link servedEncryptor} made.
 * @param fetch The plain `fetch` the encrypted request goes out through. Default: the global one.
 * @param loadSend Loads the chunk (tests replace it). Default: the on-demand chunk.
 */
export function servedFetch(
  encryptor: ServedEncryptor,
  fetch?: MountFetch,
  loadSend: () => Promise<ServedChunk> = loadChunk,
): MountFetch {
  let made: MountFetch | undefined;
  return async (input, init) =>
    (made ??= (await loadSend()).mountFetch({ fetch, encryptor }))(input, init);
}
