/**
 * What an app's catalogues say: each full key's English and the table of
 * its arguments and tags, read once, and `checkMessages`, which holds
 * translations to them. Nothing runs at load.
 */
import type { MessageTable } from "./core/check";
import { isRecord, messagesProblems } from "./core/check";
import { messageShape, parseMessage } from "./core/parse";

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
  for (const catalogue of catalogues as unknown[]) {
    if (
      !isRecord(catalogue) ||
      typeof catalogue.namespace !== "string" ||
      !isRecord(catalogue.messages)
    ) {
      throw new TypeError(
        `${fn}: each of catalogues must be a defineMessages() catalogue`,
      );
    }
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
          `${fn}: the English of ${JSON.stringify(full)} does not parse: ${(error as Error).message}`,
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

/**
 * `messages` with each locale's JSON text parsed; a locale's text that is
 * not JSON is reported in `problems` and left out.
 */
export function parseJsonMessages(messages: unknown): {
  messages: unknown;
  problems: string[];
} {
  if (!isRecord(messages)) return { messages, problems: [] };
  const out: Record<string, unknown> = {};
  const problems: string[] = [];
  for (const [locale, value] of Object.entries(messages)) {
    if (typeof value !== "string") {
      out[locale] = value;
      continue;
    }
    try {
      out[locale] = JSON.parse(value) as unknown;
    } catch (error) {
      problems.push(
        `messages[${JSON.stringify(locale)}] is not JSON: ${(error as Error).message}`,
      );
    }
  }
  return { messages: out, problems };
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
  const parsed = parseJsonMessages(messages);
  return [
    ...parsed.problems,
    ...messagesProblems(parsed.messages, read.table, {
      english: read.englishRecord,
    }),
  ];
}
