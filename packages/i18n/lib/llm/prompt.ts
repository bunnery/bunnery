/**
 * The prompt `llmTranslator()` writes and the answer it reads. Browser-safe
 * and pure; nothing runs at load.
 */
import type { TranslateRequest } from "../machine";
import { categoriesOf } from "../core/check";

/** Who the errors are from. */
const FN = "llmTranslator";

/** The language's name in English, when `Intl` knows it, beside its tag. */
function languageName(lang: string): string {
  try {
    const name = new Intl.DisplayNames(["en"], { type: "language" }).of(lang);
    return name === undefined || name === lang ? lang : `${name} (${lang})`;
  } catch {
    return lang;
  }
}

/**
 * The prompt for a batch of messages, all into `lang`: the rules, then the
 * messages as a JSON array of `{ key, english, note? }`.
 */
export function promptFor(
  lang: string,
  requests: readonly TranslateRequest[],
): string {
  const cardinal = categoriesOf(lang, false);
  const ordinal = categoriesOf(lang, true);
  const messages = requests.map((request) =>
    request.note === undefined
      ? { key: request.message, english: request.enValue }
      : { key: request.message, english: request.enValue, note: request.note },
  );
  return [
    `Translate each user interface message below from English into ${languageName(lang)}.`,
    "",
    "The messages are in ICU MessageFormat. For each one:",
    "- Translate only the human-readable text.",
    "- Keep every placeholder such as {name} or {count, number} exactly as written, and do not translate what is inside its braces.",
    "- Keep every tag such as <b>…</b> or <link>…</link>: the same names, around the matching words.",
    "- In {x, plural, …}, {x, selectordinal, …} and {x, select, …}, keep the variable, the keyword and every selector (=0, one, other, …) as written, translate the text of each branch, and keep # where the count goes.",
    `- A plural must have a branch for each of these categories: ${cardinal.join(", ") || "other"}; an ordinal (selectordinal) for each of: ${ordinal.join(", ") || "other"}. Add the missing ones, worded for that number, and keep other.`,
    "- Use the note, when there is one, to understand the message; do not translate it.",
    "",
    `Answer with a JSON array of ${requests.length} strings, the translations in the same order, and nothing else.`,
    "",
    JSON.stringify(messages, null, 2),
  ].join("\n");
}

/**
 * The translations an answer holds: the JSON array of strings in it, code
 * fences and any text around it ignored.
 *
 * @throws An `Error` when there is no such array, or it does not hold
 *   `count` strings.
 */
export function answerOf(answer: string, count: number): string[] {
  const start = answer.indexOf("[");
  const end = answer.lastIndexOf("]");
  let read: AnswerRead;
  try {
    if (start === -1 || end < start) throw new SyntaxError("no array");
    read = readStrings(JSON.parse(answer.slice(start, end + 1)));
  } catch {
    throw new Error(`${FN}: the model's answer holds no JSON array of strings`);
  }
  if (read.length !== count || read.texts.length !== count) {
    throw new Error(
      `${FN}: the model answered ${read.length ?? "no"} strings for ${count} messages`,
    );
  }
  return read.texts;
}

/** What a parsed answer holds. */
interface AnswerRead {
  /** Its length, when it is an array. */
  readonly length: number | undefined;
  /** Its strings. */
  readonly texts: string[];
}

/** A parsed answer's length, when it is an array, and its strings. */
function readStrings(parsed: unknown): AnswerRead {
  if (!Array.isArray(parsed)) return { length: undefined, texts: [] };
  return {
    length: parsed.length,
    texts: parsed.filter((each): each is string => typeof each === "string"),
  };
}
