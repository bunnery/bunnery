/**
 * `@bunnery/i18n/deepl`: `deeplTranslator()`, a machine translator on
 * DeepL's text translation API, over `fetch` and with no dependency. Each
 * message goes as XML with its arguments, plurals and tags turned into
 * elements DeepL keeps, so they come back as they were. Runs wherever
 * `fetch` does; keep the key on a server. Nothing runs at load.
 */
import type { MachineTranslator, TranslateRequest } from "../machine";
import type { Encoded } from "./xml";
import { readErrorMessage } from "../core/read";
import { endpointFor, retryAfter, targetLanguage } from "./service";
import { decodeMessage, encodeMessage } from "./xml";

/** Who the errors are from. */
const FN = "deeplTranslator";

/** The most texts one request carries. */
const MAX_TEXTS = 50;

/** The most bytes of text one request carries, under DeepL's 128 KiB request limit. */
const MAX_BYTES = 100 * 1024;

/** The formality values DeepL takes. */
const FORMALITIES = [
  "default",
  "more",
  "less",
  "prefer_more",
  "prefer_less",
] as const;

/** Whether another try may succeed: too many requests, or the service's own failure (a `5xx`). */
function retryable(status: number): boolean {
  return status === 429 || status >= 500;
}

/**
 * An error the machine retries, after `retryAfterMs` when DeepL said how
 * long to wait; with `retryable: false`, one it does not.
 */
function failure(
  message: string,
  mark: { retryAfterMs?: number; retryable?: false } = {},
): Error {
  const error = new Error(`${FN}: ${message}`);
  if (mark.retryAfterMs !== undefined) {
    Object.assign(error, { retryAfterMs: mark.retryAfterMs });
  }
  if (mark.retryable === false) Object.assign(error, { retryable: false });
  return error;
}

/** What DeepL's error body says, cut short, or `""`. */
async function detailOf(response: Response): Promise<string> {
  try {
    return readDetail(await response.json());
  } catch {
    return "";
  }
}

/** The message of DeepL's error body (`message`, or else `error.message`), cut short, or `""`. */
function readDetail(body: unknown): string {
  if (typeof body !== "object" || body === null) return "";
  if (
    "message" in body &&
    body.message !== undefined &&
    body.message !== null
  ) {
    return readDetailText(body.message);
  }
  if (
    "error" in body &&
    typeof body.error === "object" &&
    body.error !== null &&
    "message" in body.error
  ) {
    return readDetailText(body.error.message);
  }
  return "";
}

/** A detail's text, cut short, when it is a string; else `""`. */
function readDetailText(message: unknown): string {
  return typeof message === "string" ? `: ${message.slice(0, 200)}` : "";
}

/** DeepL's answer, read: how many translations it holds, and their texts when every one is a string. */
function readTranslations(answer: unknown): {
  readonly count: number | undefined;
  readonly texts: string[] | undefined;
} {
  if (
    typeof answer !== "object" ||
    answer === null ||
    !("translations" in answer) ||
    !Array.isArray(answer.translations)
  ) {
    return { count: undefined, texts: undefined };
  }
  const texts: string[] = [];
  for (const each of answer.translations) {
    const text = readText(each);
    if (text === undefined) {
      return { count: answer.translations.length, texts: undefined };
    }
    texts.push(text);
  }
  return { count: texts.length, texts };
}

/** One translation's text, when it is a string. */
function readText(translation: unknown): string | undefined {
  return typeof translation === "object" &&
    translation !== null &&
    "text" in translation &&
    typeof translation.text === "string"
    ? translation.text
    : undefined;
}

/**
 * A machine translator on DeepL. Messages of one language and one note go
 * in one request (up to 50, and 100 KiB of text), the note as DeepL's
 * `context`, which shapes the translation and is not translated.
 *
 * ```ts
 * createI18n({ catalogues, translate: deeplTranslator({ apiKey: Bun.env.DEEPL_API_KEY! }) });
 * ```
 *
 * A plural gets every category the target language uses before it is sent,
 * each missing one written from `other`, so a language with more plural
 * forms than English comes back whole: review those, since DeepL sees the
 * same English in each. A `429` or a `5xx` is retried, after the
 * `Retry-After` DeepL sends when it sends one; any other refusal (`403` a
 * wrong key, `456` the quota used up) fails the batch at once, with
 * `retryable: false`, and opens the instance's circuit for `cooldownMs`.
 *
 * @throws A `TypeError` for an empty key, an endpoint that is not a URL,
 *   or a formality DeepL does not take.
 */
export function deeplTranslator(options: {
  /** The DeepL API key. A key of the free plan ends in `:fx`. */
  readonly apiKey: string;
  /** The API's base URL. Default: `https://api-free.deepl.com` for a key ending in `:fx`, `https://api.deepl.com` for any other. */
  readonly endpoint?: string;
  /** How formal the translation is: `"more"`, `"less"`, `"prefer_more"`, `"prefer_less"` (the `prefer_` ones fall back where a language has no formality), or `"default"`. Default: DeepL's. */
  readonly formality?: (typeof FORMALITIES)[number];
  /** A DeepL glossary's id, applied to every request. Default: none. */
  readonly glossaryId?: string;
}): Exclude<MachineTranslator, (request: TranslateRequest) => Promise<string>> {
  const { apiKey, formality, glossaryId } = options;
  if (typeof apiKey !== "string" || apiKey.trim() === "") {
    throw new TypeError(`${FN}: apiKey must be a non-empty string`);
  }
  let base: URL;
  try {
    base = new URL(options.endpoint ?? endpointFor(apiKey));
  } catch {
    throw new TypeError(`${FN}: endpoint must be a URL`);
  }
  if (formality !== undefined && !FORMALITIES.includes(formality)) {
    throw new TypeError(
      `${FN}: formality must be one of ${FORMALITIES.join(", ")}`,
    );
  }
  if (
    glossaryId !== undefined &&
    (typeof glossaryId !== "string" || glossaryId === "")
  ) {
    throw new TypeError(`${FN}: glossaryId must be a non-empty string`);
  }
  const url = new URL(
    "v2/translate",
    base.href.endsWith("/") ? base : `${base.href}/`,
  );
  const headers = {
    authorization: `DeepL-Auth-Key ${apiKey}`,
    "content-type": "application/json",
  };

  /** One request to DeepL: the texts of one language and one note. */
  const call = async (
    requests: readonly TranslateRequest[],
    encoded: readonly Encoded[],
  ): Promise<string[]> => {
    const first = requests[0]!;
    const signal = AbortSignal.any(requests.map((each) => each.signal));
    signal.throwIfAborted();
    const body: Record<string, string | readonly string[]> = {
      text: encoded.map((each) => each.xml),
      source_lang: "EN",
      target_lang: targetLanguage(first.lang),
      tag_handling: "xml",
    };
    if (first.note !== undefined) body.context = first.note;
    if (formality !== undefined) body.formality = formality;
    if (glossaryId !== undefined) body.glossary_id = glossaryId;
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) {
      throw failure(
        `DeepL answered ${response.status}${await detailOf(response)}`,
        retryable(response.status)
          ? { retryAfterMs: retryAfter(response.headers.get("retry-after")) }
          : { retryable: false },
      );
    }
    const { count, texts } = readTranslations(await response.json());
    if (texts === undefined || texts.length !== requests.length) {
      throw failure(
        `DeepL answered ${count ?? "no"} translations for ${requests.length} messages`,
      );
    }
    return texts.map((text, at) => {
      try {
        return decodeMessage(text, encoded[at]!);
      } catch (error) {
        throw failure(
          `DeepL's translation of ${requests[at]!.message} into ${first.lang} lost its markup (${readErrorMessage(error)})`,
        );
      }
    });
  };

  const translateMany = async (
    requests: readonly TranslateRequest[],
  ): Promise<readonly string[]> => {
    const answers: string[] = Array.from({ length: requests.length });
    const groups = new Map<string, number[]>();
    for (let at = 0; at < requests.length; at++) {
      const request = requests[at]!;
      const group = `${request.lang}\u0000${request.note ?? ""}\u0000${request.note === undefined}`;
      const list = groups.get(group);
      if (list === undefined) groups.set(group, [at]);
      else list.push(at);
    }
    for (const indexes of groups.values()) {
      let chunk: number[] = [];
      let bytes = 0;
      const encoded = new Map<number, Encoded>();
      const send = async (): Promise<void> => {
        if (chunk.length === 0) return;
        const texts = await call(
          chunk.map((at) => requests[at]!),
          chunk.map((at) => encoded.get(at)!),
        );
        chunk.forEach((at, index) => {
          answers[at] = texts[index]!;
        });
        chunk = [];
        bytes = 0;
      };
      for (const at of indexes) {
        const request = requests[at]!;
        const one = encodeMessage(request.enValue, request.lang);
        encoded.set(at, one);
        const size = one.xml.length * 3;
        if (chunk.length === MAX_TEXTS || bytes + size > MAX_BYTES) {
          await send();
        }
        chunk.push(at);
        bytes += size;
      }
      await send();
    }
    return answers;
  };

  return {
    name: "deepl",
    translate: async (request) => (await translateMany([request]))[0]!,
    translateMany,
  };
}
