/**
 * Which of the docs viewer's requests are encrypted, decided in one place for
 * the served viewer (`docsUi()` with `encryption`) and the mounted one
 * (`mountDocsUi()` with a host `encryptor`). A module of its own, with no
 * import, so a mount reaches it without the encryption chunk.
 */
import type { FetchLike } from "./api/client";

/** What {@link docsEncryptedFetch} chooses between. */
export interface DocsEncryptedFetchOptions {
  /** Sends a request encrypted, and opens its answer. */
  encrypted: (input: string, init: RequestInit) => Promise<Response>;
  /** Sends a request as it is. */
  plain: (input: string, init: RequestInit) => Promise<Response>;
  /** The viewer's own document route (a `docsUi()` thunk's `document.json`), sent plain; `null` for none. */
  own: string | null;
}

/**
 * The viewer's `fetch` when it encrypts: the document through `encrypted`
 * (unless it is the viewer's own route, `own`), and a try-it request through
 * `encrypted` only when the document marks its operation encrypted
 * (`x-bunnery-encryption`, which `encryptedRoute()` writes), so an operation
 * the API answers in plain text is sent plain, as its route expects.
 */
export function docsEncryptedFetch({
  encrypted,
  plain,
  own,
}: DocsEncryptedFetchOptions): FetchLike {
  return (input, init, call) =>
    input === own || call?.encrypted === false
      ? plain(input, init)
      : encrypted(input, init);
}
