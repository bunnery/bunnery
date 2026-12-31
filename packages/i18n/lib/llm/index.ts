/**
 * `@bunnery/i18n/llm`: `llmTranslator()`, a machine translator on any
 * language model. The app passes its own completion function (any
 * provider, any SDK), so the package depends on none: the adapter writes
 * the prompt and reads the answer. Browser-safe; nothing runs at load.
 */
import type { MachineTranslator, TranslateRequest } from "../machine";
import { answerOf, promptFor } from "./prompt";

/** Who the errors are from. */
const FN = "llmTranslator";

/**
 * A machine translator on a language model the app calls itself. Messages
 * of one language go in one prompt, which tells the model to keep each
 * message's placeholders, tags and plural selectors, to give a plural every
 * category the language uses, and to answer with a JSON array of strings;
 * every translation is then checked against its English like any other.
 *
 * ```ts
 * createI18n({
 *   catalogues,
 *   translate: llmTranslator({
 *     name: "my-model",
 *     complete: (prompt, { signal }) => myModel.complete(prompt, { signal }),
 *   }),
 * });
 * ```
 *
 * @throws A `TypeError` when `complete` is not a function or `name` is not
 *   a non-empty string.
 */
export function llmTranslator(options: {
  /**
   * Sends the prompt to the model and resolves with the text of its answer.
   * Pass `signal` on to the request, so a timed-out or closed instance stops
   * waiting for it. What it throws reaches the instance as it is: an error
   * carrying `retryable: false` (the model's API refused the key, say) is
   * not tried again, and one carrying `retryAfterMs` waits that long.
   */
  readonly complete: (
    prompt: string,
    options: {
      /** Aborted when the request times out or the instance closes. */
      readonly signal: AbortSignal;
    },
  ) => Promise<string>;
  /** The name recorded with each translation it makes (the model's, say). Default: `"llm"`. */
  readonly name?: string;
}): Exclude<MachineTranslator, (request: TranslateRequest) => Promise<string>> {
  const { complete, name = "llm" } = options;
  if (typeof complete !== "function") {
    throw new TypeError(`${FN}: complete must be a function`);
  }
  if (typeof name !== "string" || name.trim() === "") {
    throw new TypeError(`${FN}: name must be a non-empty string`);
  }
  const translateMany = async (
    requests: readonly TranslateRequest[],
  ): Promise<readonly string[]> => {
    const answers: string[] = Array.from({ length: requests.length });
    const byLang = new Map<string, number[]>();
    for (let at = 0; at < requests.length; at++) {
      const request = requests[at]!;
      const list = byLang.get(request.lang);
      if (list === undefined) byLang.set(request.lang, [at]);
      else list.push(at);
    }
    for (const [lang, indexes] of byLang) {
      const batch = indexes.map((at) => requests[at]!);
      const signal = AbortSignal.any(batch.map((each) => each.signal));
      signal.throwIfAborted();
      const texts = answerOf(
        await complete(promptFor(lang, batch), { signal }),
        batch.length,
      );
      indexes.forEach((at, index) => {
        answers[at] = texts[index]!;
      });
    }
    return answers;
  };
  return {
    name,
    translate: async (request) => (await translateMany([request]))[0]!,
    translateMany,
  };
}
