/**
 * The docs viewer's words for its failed calls, by code: loading the
 * document, or a call tried from it. The viewer serves no API of its own, so
 * its codes are the ones its client raises and `HTTP_<status>`. Shown in
 * every language but English, where the client's own title (or the server's)
 * is; never bundled: a translation reaches the page in its language's
 * chunk, looked up by `useDescribeDocsProblems` (`problemWords.ts`).
 */
import { defineMessages } from "../kit/i18n/define";

/** The codes the viewer's client raises itself, and `HTTP` for every `HTTP_<status>`. */
type DocsWordedCode = "NETWORK_ERROR" | "INVALID_RESPONSE" | "HTTP";

/** See the module's description. */
export const DOCS_PROBLEMS = defineMessages("docs.problems", {
  /** The heading of a call that got no answer: offline, or the server is down. */
  NETWORK_ERROR: "The server could not be reached",
  /** The heading of a call whose answer was not the JSON it should have been. */
  INVALID_RESPONSE: "The server answered something other than JSON",
  /** The heading of a call the server refused with an HTTP error; its status is shown beside it. */
  HTTP: "The request failed",
}) satisfies { readonly messages: Readonly<Record<DocsWordedCode, string>> };
