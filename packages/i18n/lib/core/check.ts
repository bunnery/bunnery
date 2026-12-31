/**
 * Checking messages against their English: the shape of an object of
 * locales and keys, each message's ICU, and its arguments, tags and plural
 * branches. Browser-safe and pure: nothing done at load.
 */
import type { MessagePart } from "./parse";
import { canonicalLocale } from "./locale";
import { PART, messageShape, parseMessage } from "./parse";
import { readErrorMessage } from "./read";

/**
 * Whether a value is a plain object (not `null`, not an array). What it
 * holds is read member by member, with `in` and the readers.
 */
export function isRecord(value: unknown): value is object {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What {@link messagesProblems} checks beyond the shape and the table. */
export interface MessagesCheckOptions {
  /**
   * The English of each key: with it, a plural or ordinal the English varies
   * by category must have a branch for every category the locale it is
   * written in gives a whole number below 200 (`few` and `many` in Polish). Default: none, which checks no
   * plural branch.
   */
  english?: Readonly<Record<string, string>>;
}

/** The plurals and ordinals of `parts`, by argument name, nested ones included. */
function plurals(
  parts: readonly MessagePart[],
  out = new Map<string, MessagePart[]>(),
): Map<string, MessagePart[]> {
  for (const each of parts) {
    if (each.kind === PART.plural || each.kind === PART.selectordinal) {
      const list = out.get(each.text) ?? [];
      list.push(each);
      out.set(each.text, list);
    }
    if (each.branches !== null) {
      for (const branch of each.branches.values()) plurals(branch, out);
    }
    if (each.children !== null) plurals(each.children, out);
  }
  return out;
}

/** Whether a plural varies by category: a branch besides `other` that is not an exact `=N`. */
function variesByCategory(part: MessagePart): boolean {
  for (const selector of part.branches!.keys()) {
    if (selector !== "other" && !selector.startsWith("=")) return true;
  }
  return false;
}

/** The categories each locale uses, by locale and type, found once each. */
const usedCategories = new Map<string, readonly string[]>();

/** The plural categories, in CLDR's order. */
const CATEGORY_ORDER = ["zero", "one", "two", "few", "many", "other"];

/** The counts a category must turn up among to be required: every whole number below this. */
const COUNTS_READ = 200;

/**
 * The categories `locale` gives a whole number below 200, for a plural or
 * an ordinal: what a count on a page reaches. French's `many`, which only
 * a million or more takes, is not required; Polish's `few` and `many`
 * are. None for a locale `Intl` refuses.
 */
export function categoriesOf(
  locale: string,
  ordinal: boolean,
): readonly string[] {
  const key = `${ordinal ? "o" : "c"}${locale}`;
  let found = usedCategories.get(key);
  if (found === undefined) {
    const seen = new Set<string>();
    try {
      const rules = new Intl.PluralRules(locale, {
        type: ordinal ? "ordinal" : "cardinal",
      });
      for (let count = 0; count < COUNTS_READ; count++) {
        seen.add(rules.select(count));
      }
    } catch {
      // Not a locale `Intl` knows: nothing is required.
    }
    found = CATEGORY_ORDER.filter((category) => seen.has(category));
    usedCategories.set(key, found);
  }
  return found;
}

/**
 * The plural branches `translation` lacks for `locale`: for each plural or
 * ordinal the English varies by category, every category the locale gives
 * a whole number below 200 needs a branch. One sentence per missing set; none when it has them.
 */
export function pluralProblems(
  english: string | readonly MessagePart[],
  translation: readonly MessagePart[],
  locale: string,
): string[] {
  let ours: Map<string, MessagePart[]>;
  try {
    ours = plurals(
      typeof english === "string" ? parseMessage(english) : english,
    );
  } catch {
    return [];
  }
  const problems: string[] = [];
  for (const [name, theirs] of plurals(translation)) {
    if (!(ours.get(name) ?? []).some(variesByCategory)) continue;
    for (const part of theirs) {
      const ordinal = part.kind === PART.selectordinal;
      const missing = categoriesOf(locale, ordinal).filter(
        (category) => !part.branches!.has(category),
      );
      if (missing.length > 0) {
        problems.push(
          `{${name}, ${ordinal ? "selectordinal" : "plural"}} has no ${missing.map((each) => `"${each}"`).join(", ")} branch, which ${locale} uses`,
        );
      }
    }
  }
  return problems;
}

/** What a table says of one key: the arguments and tags its English message uses. */
export interface MessageEntry {
  /** The argument names, sorted. */
  readonly args: readonly string[];
  /** The tag names, sorted. */
  readonly tags: readonly string[];
}

/** A set of keys and what each English message uses: generated from catalogues. */
export type MessageTable = Readonly<Record<string, MessageEntry>>;

/**
 * The problems of `messages`, each a sentence naming the locale and the key
 * (`messages.fr["checkout.total"]: …`); none means they are usable.
 * Checked: an object of locale tags, each an object of keys; each value a
 * string with something besides spaces, in ICU that parses; with a `table`,
 * each key one of its keys, using no argument or tag its English message
 * does not have; and with `options.english`, each plural that the English
 * varies has a branch for every category of its locale.
 */
export function messagesProblems<TMessages>(
  messages: TMessages,
  table?: MessageTable,
  options: MessagesCheckOptions = {},
): string[] {
  if (messages === undefined) return [];
  if (!isRecord(messages)) {
    return ["messages must be an object of locales, each an object of keys"];
  }
  const problems: string[] = [];
  for (const [locale, entries] of Object.entries(messages)) {
    const where = `messages[${JSON.stringify(locale)}]`;
    if (canonicalLocale(locale) === undefined) {
      problems.push(
        `${where}: ${JSON.stringify(locale)} is not a BCP 47 language tag`,
      );
      continue;
    }
    if (!isRecord(entries)) {
      problems.push(`${where} must be an object of keys and messages`);
      continue;
    }
    for (const [key, value] of Object.entries(entries)) {
      const at = `${where}[${JSON.stringify(key)}]`;
      const entry = table?.[key];
      if (
        table !== undefined &&
        (entry === undefined || !Object.hasOwn(table, key))
      ) {
        problems.push(`${at}: there is no message with this key`);
        continue;
      }
      if (typeof value !== "string" || value.trim() === "") {
        problems.push(`${at} must be a non-empty string`);
        continue;
      }
      let shape;
      let parts;
      try {
        parts = parseMessage(value);
        shape = messageShape(parts);
      } catch (error) {
        problems.push(`${at}: ${readErrorMessage(error)}`);
        continue;
      }
      const english = options.english?.[key];
      if (english !== undefined) {
        for (const problem of pluralProblems(english, parts, locale)) {
          problems.push(`${at}: ${problem}`);
        }
      }
      if (entry === undefined) continue;
      for (const name of shape.args.keys()) {
        if (!entry.args.includes(name)) {
          problems.push(
            `${at}: {${name}} is not an argument of this message${entry.args.length === 0 ? " (it takes none)" : ` (it takes ${entry.args.map((each) => `{${each}}`).join(", ")})`}`,
          );
        }
      }
      for (const name of shape.tags) {
        if (!entry.tags.includes(name)) {
          problems.push(`${at}: <${name}> is not a tag of this message`);
        }
      }
    }
  }
  return problems;
}
