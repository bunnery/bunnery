/**
 * Declaring a screen's text: `defineMessages("jobs.runners", { … })`, its
 * English in ICU MessageFormat, next to the screen that shows it, so a lazy
 * screen's chunk carries its own words. The strings are the source of the
 * types: a call with a wrong key or a wrong argument does not compile.
 * Nothing runs at load beyond freezing the object.
 */

/** A screen's messages: its namespace and its English, by key. */
export interface MessageCatalogue<
  M extends Readonly<Record<string, string>> = Readonly<Record<string, string>>,
> {
  /** The namespace, `<ui>.<area>` (`"jobs.runners"`, `"kit.pager"`): each key's full name is `<namespace>.<key>`. */
  readonly namespace: string;
  /** The English messages, by key. */
  readonly messages: M;
}

/** A namespace: lower-case words of letters and digits, separated by dots, at least two (`"kit.locale"`). */
const NAMESPACE = /^[a-z][a-zA-Z0-9]*(?:\.[a-z][a-zA-Z0-9]*)+$/;

/** A key inside a namespace: a letter, then letters, digits and underscores. */
const KEY = /^[a-z]\w*$/i;

/**
 * Declares a screen's English messages under `namespace`
 * (`<ui>.<area>`): each value an ICU message. The literal types are kept
 * (no `as const` needed), so each key's arguments are read from its string.
 *
 * @throws A `TypeError` for a namespace or key of the wrong form: a mistake
 * in the code, caught by the screen's first test.
 */
export function defineMessages<
  const M extends Readonly<Record<string, string>>,
>(namespace: string, messages: M): MessageCatalogue<M> {
  if (!NAMESPACE.test(namespace)) {
    throw new TypeError(
      `defineMessages: ${JSON.stringify(namespace)} is not a namespace like "jobs.runners"`,
    );
  }
  for (const key of Object.keys(messages)) {
    if (!KEY.test(key)) {
      throw new TypeError(
        `defineMessages(${JSON.stringify(namespace)}): ${JSON.stringify(key)} is not a key like "killRequested"`,
      );
    }
  }
  return Object.freeze({
    namespace,
    messages: Object.freeze({ ...messages }) as M,
  });
}
