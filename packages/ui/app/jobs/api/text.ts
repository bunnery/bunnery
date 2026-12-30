/**
 * The jobs UI's API layer's own English: the title an error answer gets when
 * it has none of its own. It stands in for a server's English title, as an
 * answer's status text does; in another language the screens word the error
 * by its code (`jobs.problems`, `HTTP` for every `HTTP_<status>`), so these
 * are shown in English only.
 */
import type { Translator } from "../../../lib/kit/browser/i18n/translate.ts";
import { createTranslator } from "../../../lib/kit/browser/i18n/translate.ts";
import { defineMessages } from "../../kit/i18n/define";

/** See the module's description. */
export const API_TEXT = defineMessages("jobs.api", {
  /** The title of an error answer with no status text (an HTTP/2 answer has none); `status` is its HTTP status. Shown in English only: another language words the error by its code. */
  requestFailed: "Request failed ({status})",
});

/** The English formatter, made on the first error that needs it. */
let english: Translator | undefined;

/** The title of an error answer with no status text: `Request failed (502)`. */
export function requestFailedTitle(status: number): string {
  english ??= createTranslator({ locale: "en" });
  return english.text(
    `${API_TEXT.namespace}.requestFailed`,
    API_TEXT.messages.requestFailed,
    { status },
  );
}
