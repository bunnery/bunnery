/**
 * The command line's checks of translation files against their English:
 * one sentence per problem, naming the locale and the key. Nothing runs at
 * load.
 */
import type { MessagePart } from "../core/parse";
import { categoriesOf } from "../core/check";
import { messageShape, PART, parseMessage } from "../core/parse";
import { readErrorMessage } from "../core/read";

/**
 * The length of the longest text a message can read as: literal text,
 * each argument, `#` and tag as written, and of each plural, ordinal and
 * select its longest branch alone. A language with more plural categories
 * writes more branches, which no reader sees at once, so the length rule
 * reads one.
 */
function longestReading(parts: readonly MessagePart[]): number {
  let length = 0;
  for (const each of parts) {
    switch (each.kind) {
      case PART.text:
        length += each.text.length;
        break;
      case PART.pound:
        length += 1;
        break;
      case PART.tag:
        length += each.text.length * 2 + 5 + longestReading(each.children!);
        break;
      case PART.plural:
      case PART.selectordinal:
      case PART.select: {
        let longest = 0;
        for (const branch of each.branches!.values()) {
          longest = Math.max(longest, longestReading(branch));
        }
        length += longest;
        break;
      }
      default:
        // `{name}`, `{n, number}`, `{at, date}`: as wide as its name.
        length += each.text.length + 2;
    }
  }
  return length;
}

/**
 * What is wrong with `translation`, the `locale` text of `key`, against its
 * `english`: missing or empty, a parse error, an argument or a tag the
 * English does not have (or one it has that is missing), a plural without a
 * category the language uses, or a length past three times the English
 * (each read at its longest: one branch of each plural and select).
 */
export function translationProblems<TTranslation>(
  locale: string,
  key: string,
  english: string,
  translation: TTranslation,
): string[] {
  const where = `${locale} ${key}`;
  if (typeof translation !== "string" || translation.trim() === "") {
    return [`${where}: missing or empty`];
  }
  let parts: readonly MessagePart[];
  try {
    parts = parseMessage(translation);
  } catch (error) {
    return [`${where}: ${readErrorMessage(error)}`];
  }
  const problems: string[] = [];
  const wanted = messageShape(parseMessage(english));
  const shape = messageShape(parts);
  for (const name of shape.args.keys()) {
    if (!wanted.args.has(name)) {
      problems.push(`${where}: {${name}} is not an argument of the English`);
    }
  }
  for (const name of wanted.args.keys()) {
    if (!shape.args.has(name)) {
      problems.push(`${where}: {${name}} of the English is missing`);
    }
  }
  for (const name of shape.tags) {
    if (!wanted.tags.has(name)) {
      problems.push(`${where}: <${name}> is not a tag of the English`);
    }
  }
  for (const name of wanted.tags) {
    if (!shape.tags.has(name)) {
      problems.push(`${where}: <${name}> of the English is missing`);
    }
  }
  const visit = (list: readonly MessagePart[]): void => {
    for (const part of list) {
      if (part.kind === PART.plural || part.kind === PART.selectordinal) {
        // The categories a count below 200 reaches, as createI18n() and the
        // translator adapters require: French's "many" (a million) is not
        // one, and falls back to "other".
        const needed = categoriesOf(locale, part.kind === PART.selectordinal);
        const has = new Set(part.branches!.keys());
        const missing = needed.filter((category) => !has.has(category));
        if (missing.length > 0) {
          problems.push(
            `${where}: {${part.text}} has no ${missing.join(", ")} branch, which ${locale} uses`,
          );
        }
      }
      for (const branch of part.branches?.values() ?? []) visit(branch);
      if (part.children !== null) visit(part.children);
    }
  };
  visit(parts);
  const length = longestReading(parts);
  const englishLength = longestReading(parseMessage(english));
  if (length > englishLength * 3 + 10) {
    problems.push(
      `${where}: ${length} characters at its longest, past three times the English (${englishLength})`,
    );
  }
  return problems;
}

/**
 * Every problem of one locale's translations against `english` (by full
 * key): a key English does not have, and each English key's
 * {@link translationProblems}. `only` limits the keys checked to those it
 * accepts, for a file that holds part of an app's messages.
 */
export function localeProblems<TValue>(
  locale: string,
  translations: Readonly<Record<string, TValue>>,
  english: ReadonlyMap<string, string>,
  only: (key: string) => boolean = () => true,
): string[] {
  const problems: string[] = [];
  for (const key of Object.keys(translations)) {
    if (!english.has(key)) {
      problems.push(
        `${locale} ${key}: there is no English message with this key`,
      );
    }
  }
  for (const [key, value] of english) {
    if (!only(key)) continue;
    problems.push(
      ...translationProblems(locale, key, value, translations[key]),
    );
  }
  return problems;
}
