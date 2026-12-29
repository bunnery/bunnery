/**
 * The docs viewer's `fetch` on a page served with `encryption`, in a module
 * of its own (no DOM, no React), which the served page's boot uses.
 */
import type { DocsUiConfig } from "../../lib/docs/browser/config.ts";
import type { FetchLike } from "./api/client";
import type { ServedChunk } from "../kit/servedEncryptor";
import { servedEncryptor, servedFetch } from "../kit/servedEncryptor";
import { docsEncryptedFetch } from "./encryptedFetch";

/**
 * The viewer's `fetch` on a page served with `encryption`: the document
 * through the encryptor when it comes from a URL, and a try-it request when
 * the document marks its operation encrypted (`x-bunnery-encryption`, which
 * `encryptedRoute()` writes), so an operation the API answers in plain text
 * is sent plain ({@link docsEncryptedFetch}, the mounted viewer's rule too).
 * The document a `docsUi()` thunk gives, which the viewer's own router
 * serves at `<basePath>/document.json`, is plain. `send`
 * is the plain `fetch` (tests pass theirs), `loadSend` the encryptor's
 * chunk (tests replace it). `undefined` without `encryption`: plain
 * requests through the global `fetch`.
 */
export function docsServedFetch(
  config: Pick<DocsUiConfig, "basePath" | "documentUrl" | "encryption">,
  send?: FetchLike,
  loadSend?: () => Promise<ServedChunk>,
): FetchLike | undefined {
  const encryptor = servedEncryptor(config.encryption, loadSend);
  if (encryptor === undefined) return send;
  const encrypted = servedFetch(encryptor, send, loadSend);
  // The thunk's route, as `docsUi()` names it.
  const own =
    config.documentUrl === `${config.basePath}/document.json`
      ? config.documentUrl
      : null;
  return docsEncryptedFetch({
    encrypted,
    plain: send ?? ((input, init) => globalThis.fetch(input, init)),
    own,
  });
}
