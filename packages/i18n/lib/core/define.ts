/**
 * Declaring messages: `defineMessages("checkout", { … })`, their English in
 * ICU MessageFormat, next to the code that shows them, so a lazy chunk
 * carries its own words. The strings are the source of the types: a call
 * with a wrong key or a wrong argument does not compile. Nothing runs at
 * load.
 */

/**
 * One English message: its full key, its text in ICU MessageFormat, and a
 * note for whoever translates it. A catalogue holds one per key
 * (`CHECKOUT.items`), and a stream of English is a sequence of them.
 */
export interface EnglishEntry<
  K extends string = string,
  S extends string = string,
> {
  /** The full key, `<namespace>.<key>` (`"checkout.items"`). */
  readonly key: K;
  /** The English, in ICU MessageFormat. */
  readonly message: S;
  /** What a translator should know (what `{count}` counts); none in a catalogue, whose notes are its JSDoc. */
  readonly note?: string;
}

/** The two names a catalogue keeps for itself, which a message's key may not take. */
type Reserved = "namespace" | "messages";

/**
 * A catalogue: its namespace, its English by key, and, under each key, that
 * message's {@link EnglishEntry} (`CHECKOUT.items`), which carries its full
 * key and English to a formatter's `t`.
 */
export type MessageCatalogue<
  M extends Readonly<Record<string, string>> = Readonly<Record<string, string>>,
  N extends string = string,
> = {
  /** The namespace, `<area>` or `<ui>.<area>` (`"checkout"`, `"jobs.runners"`): each key's full name is `<namespace>.<key>`. */
  readonly namespace: N;
  /** The English messages, by key. */
  readonly messages: M;
} & {
  readonly [P in Exclude<keyof M & string, Reserved>]: EnglishEntry<
    `${N}.${P}`,
    M[P]
  >;
};

/** A namespace: words of letters and digits, the first lower-case, separated by dots (`"checkout"`, `"kit.locale"`). */
const NAMESPACE = /^[a-z][a-zA-Z0-9]*(?:\.[a-z][a-zA-Z0-9]*)*$/;

/** A key inside a namespace: a letter, then letters, digits and underscores. */
const KEY = /^[a-z]\w*$/i;

/**
 * Declares English messages under `namespace` (`"checkout"`,
 * `"jobs.runners"`): each value an ICU message. The literal types are kept
 * (no `as const` needed), so each key's arguments are read from its string.
 *
 * @throws A `TypeError` for a namespace or key of the wrong form, or a key
 * named `namespace` or `messages`, which the catalogue keeps for itself: a
 * mistake in the code, caught by its first test.
 */
export function defineMessages<
  const M extends Readonly<Record<string, string>>,
  const N extends string = string,
>(namespace: N, messages: M): MessageCatalogue<M, N> {
  if (!NAMESPACE.test(namespace)) {
    throw new TypeError(
      `defineMessages: ${JSON.stringify(namespace)} is not a namespace like "checkout" or "jobs.runners"`,
    );
  }
  const catalogue: Record<string, string | Readonly<M> | EnglishEntry> = {
    namespace,
    messages: Object.freeze({ ...messages }),
  };
  for (const key of Object.keys(messages)) {
    if (!KEY.test(key)) {
      throw new TypeError(
        `defineMessages(${JSON.stringify(namespace)}): ${JSON.stringify(key)} is not a key like "killRequested"`,
      );
    }
    if (key === "namespace" || key === "messages") {
      throw new TypeError(
        `defineMessages(${JSON.stringify(namespace)}): ${JSON.stringify(key)} is a name the catalogue keeps for itself; choose another key`,
      );
    }
    catalogue[key] = Object.freeze({
      key: `${namespace}.${key}`,
      message: messages[key],
    });
  }
  const frozen = Object.freeze(catalogue);
  if (!isCatalogue(frozen, namespace, messages)) {
    throw new TypeError(
      `defineMessages(${JSON.stringify(namespace)}): the catalogue could not be built`,
    );
  }
  return frozen;
}

/**
 * Whether `value` is the catalogue of `messages` under `namespace`: its
 * namespace, its messages, and under each key the entry with its full key
 * and English.
 */
function isCatalogue<
  M extends Readonly<Record<string, string>>,
  N extends string,
>(value: object, namespace: N, messages: M): value is MessageCatalogue<M, N> {
  if (
    Reflect.get(value, "namespace") !== namespace ||
    typeof Reflect.get(value, "messages") !== "object"
  ) {
    return false;
  }
  return Object.keys(messages).every((key) =>
    isEntry(Reflect.get(value, key), `${namespace}.${key}`, messages[key]),
  );
}

/** Whether `value` is the entry of `key` with the English `message`. */
function isEntry(
  value: unknown,
  key: string,
  message: string | undefined,
): value is EnglishEntry {
  return (
    typeof value === "object" &&
    value !== null &&
    "key" in value &&
    value.key === key &&
    "message" in value &&
    value.message === message
  );
}
