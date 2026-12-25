/**
 * The command line's checks of translation files against their English:
 * one sentence per problem, naming the locale and the key. Nothing runs at
 * load.
 */
import type { MessagePart } from "../core/parse";
import { categoriesOf } from "../core/check";
import { messageShape, PART, parseMessage } from "../core/parse";

/**
 * What is wrong with `translation`, the `locale` text of `key`, against its
 * `english`: missing or empty, a parse error, an argument or a tag the
 * English does not have (or one it has that is missing), a plural without a
 * category the language uses, or a length past three times the English.
 */
export function translationProblems(
  locale: string,
  key: string,
  english: string,
  translation: unknown,
): string[] {
  const where = `${locale} ${key}`;
  if (typeof translation !== "string" || translation.trim() === "") {
    return [`${where}: missing or empty`];
  }
  let parts: readonly MessagePart[];
  try {
    parts = parseMessage(translation);
  } catch (error) {
    return [`${where}: ${(error as Error).message}`];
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
  if (translation.length > english.length * 3 + 10) {
    problems.push(
      `${where}: ${translation.length} characters, past three times the English (${english.length})`,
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
export function localeProblems(
  locale: string,
  translations: Readonly<Record<string, unknown>>,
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
