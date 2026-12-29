/**
 * What an app's catalogues say: each full key's English and the table of
 * its arguments and tags, read once, and `checkMessages`, which holds
 * translations to them. Nothing runs at load.
 */
import type { MessageTable } from "./core/check";
import { isRecord, messagesProblems } from "./core/check";
import { messageShape, parseMessage } from "./core/parse";
import { readErrorMessage } from "./core/read";

/** Any catalogue, whatever its keys: what a list of catalogues takes. */
export interface AnyCatalogue {
  /** The namespace. */
  readonly namespace: string;
  /** The English messages, by key. */
  readonly messages: Readonly<Record<string, string>>;
}

/** The full keys of one catalogue. */
type KeysOf<T> = T extends {
  readonly namespace: infer N extends string;
  readonly messages: infer M;
}
  ? `${N}.${keyof M & string}`
  : never;

/** The full keys of `C`'s catalogues (`"checkout.items"`). */
export type CatalogueKeys<C extends readonly AnyCatalogue[]> = KeysOf<
  C[number]
>;

/** The catalogues read: each key's English, and the table of what each uses. */
export interface ReadCatalogues {
  /** Each full key's English. */
  readonly english: ReadonlyMap<string, string>;
  /** The same as a record, for the checks. */
  readonly englishRecord: Readonly<Record<string, string>>;
  /** Each full key's arguments and tags. */
  readonly table: MessageTable;
}

/**
 * Reads `catalogues`.
 *
 * @throws A `TypeError` naming `fn` for a value that is not a catalogue, a
 * key two catalogues share, or an English message that does not parse.
 */
export function readCatalogues(
  catalogues: unknown,
  fn: string,
): ReadCatalogues {
  if (!Array.isArray(catalogues)) {
    throw new TypeError(
      `${fn}: catalogues must be an array of defineMessages() catalogues`,
    );
  }
  const english = new Map<string, string>();
  const table: Record<string, MessageTable[string]> = {};
  for (let at = 0; at < catalogues.length; at++) {
    const catalogue = readCatalogue(catalogues[at], fn);
    for (const [key, message] of Object.entries(catalogue.messages)) {
      const full = `${catalogue.namespace}.${key}`;
      if (english.has(full)) {
        throw new TypeError(
          `${fn}: two catalogues have the key ${JSON.stringify(full)}`,
        );
      }
      if (typeof message !== "string") {
        throw new TypeError(
          `${fn}: the English of ${JSON.stringify(full)} must be a string`,
        );
      }
      let shape;
      try {
        shape = messageShape(parseMessage(message));
      } catch (error) {
        throw new TypeError(
          `${fn}: the English of ${JSON.stringify(full)} does not parse: ${readErrorMessage(error)}`,
          { cause: error },
        );
      }
      english.set(full, message);
      table[full] = {
        args: [...shape.args.keys()].sort(),
        tags: [...shape.tags].sort(),
      };
    }
  }
  return {
    english,
    englishRecord: Object.fromEntries(english),
    table,
  };
}

/** One of `catalogues`, as {@link readCatalogues} reads it. */
interface ReadCatalogue {
  /** The namespace. */
  readonly namespace: string;
  /** The English messages, by key: read one by one. */
  readonly messages: object;
}

/**
 * One of the catalogues given: its namespace and its messages.
 *
 * @throws A `TypeError` naming `fn` for a value that is not a catalogue.
 */
function readCatalogue(value: unknown, fn: string): ReadCatalogue {
  if (
    !isRecord(value) ||
    !("namespace" in value) ||
    typeof value.namespace !== "string" ||
    !("messages" in value) ||
    !isRecord(value.messages)
  ) {
    throw new TypeError(
      `${fn}: each of catalogues must be a defineMessages() catalogue`,
    );
  }
  return { namespace: value.namespace, messages: value.messages };
}

/** Locales' messages, as {@link readMessages} reads them. */
export interface ReadMessages {
  /** Each locale's messages, by its tag as given, for the locales with no problem. */
  readonly messages: ReadonlyMap<string, Readonly<Record<string, string>>>;
  /** Every problem, one sentence each: the JSON texts that do not parse first. */
  readonly problems: readonly string[];
}

/**
 * `messages` (an object of locales, each an object of keys or its JSON
 * text), each locale's JSON text parsed and its messages checked against
 * `table` and `english` (see `messagesProblems`). A locale whose text is not
 * JSON is reported and left out.
 */
export function readMessages<TMessages>(
  messages: TMessages,
  table?: MessageTable,
  english?: Readonly<Record<string, string>>,
): ReadMessages {
  if (!isRecord(messages)) {
    return {
      messages: new Map(),
      problems: messagesProblems(messages, table, { english }),
    };
  }
  const out = new Map<string, Readonly<Record<string, string>>>();
  const json: string[] = [];
  const problems: string[] = [];
  const checkLocale = (locale: string, value: unknown): string[] => {
    const found = messagesProblems({ [locale]: value }, table, { english });
    if (found.length === 0 && isRecord(value)) {
      out.set(locale, readStrings(value));
    }
    return found;
  };
  for (const [locale, value] of Object.entries(messages)) {
    if (typeof value !== "string") {
      problems.push(...checkLocale(locale, value));
      continue;
    }
    let found: string[];
    try {
      found = checkLocale(locale, JSON.parse(value));
    } catch (error) {
      json.push(
        `messages[${JSON.stringify(locale)}] is not JSON: ${readErrorMessage(error)}`,
      );
      continue;
    }
    problems.push(...found);
  }
  return { messages: out, problems: [...json, ...problems] };
}

/** The string members of `value`, by key. */
function readStrings(value: object): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, each] of Object.entries(value)) {
    if (typeof each === "string") out[key] = each;
  }
  return out;
}

/**
 * Every problem of `messages` against `catalogues`' English, one sentence
 * each, naming the locale and the key: a key no catalogue has, a value that
 * is not a non-empty string, ICU that does not parse, an argument or a tag
 * the English does not have, and a plural the English varies that lacks a
 * category its locale uses. A locale may be given as an object or as its
 * JSON text. An empty array means they are usable, so an app's own test can
 * assert it; `createI18n()` refuses the same problems.
 *
 * @throws A `TypeError` when `catalogues` is not an array of catalogues, or
 * an English message does not parse.
 */
export function checkMessages(
  catalogues: readonly AnyCatalogue[],
  messages: unknown,
): string[] {
  const read = readCatalogues(catalogues, "checkMessages");
  return [...readMessages(messages, read.table, read.englishRecord).problems];
}
