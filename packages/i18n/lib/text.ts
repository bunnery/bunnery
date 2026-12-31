/**
 * `LocaleText`: one locale's formatter, as an app holds it. One object per
 * locale, of one shape, reused by every request: `t` and `rich` are made
 * once, so `req.t = text.t` costs nothing. What it formats with can change
 * underneath it (a source loads, a translation arrives), which swaps its
 * formatter without making a new `LocaleText`. Nothing runs at load.
 */
import type { EnglishEntry } from "./core/define";
import type { Formats } from "./core/formats";
import type {
  RichRenderer as FormatterRenderer,
  Translator,
} from "./core/formatter";
import type {
  MessageArgs,
  MessageArgsParam,
  MessageTags,
  TextDirection,
} from "./core/types";

/** A tag's renderer in a rich call: given the tag's content (text, and the nodes the renderers made), it makes a node. */
export type RichRenderer<Node> = (children: readonly (string | Node)[]) => Node;

/** A rich message's arguments: its values, and a renderer per tag, given the tag's content. */
export type RichValues<S extends string, Node> = {
  [
    K in keyof (MessageArgs<S> & {
      [T in MessageTags<S>]: unknown;
    })
  ]: K extends MessageTags<S>
    ? RichRenderer<Node>
    : K extends keyof MessageArgs<S>
      ? MessageArgs<S>[K]
      : never;
};

/**
 * Where a rich call infers its `Node`: every argument is a value or a
 * renderer returning a `Node`. {@link RichValues} alone is a mapped type
 * over the message's keys, which TypeScript does not infer through while
 * it is still inferring the message.
 */
type RichNodeSite<Node> = Readonly<
  Record<string, string | number | Date | RichRenderer<Node>>
>;

/** A message's text, from its catalogue entry or its key. */
export interface TextFunction {
  /**
   * The message `message` (a catalogue's entry, `CHECKOUT.items`) in this
   * locale, with its arguments typed from its English. A tag's content is
   * kept as text; {@link LocaleText.rich} renders tags.
   */
  <S extends string>(
    message: EnglishEntry<string, S>,
    ...args: MessageArgsParam<S>
  ): string;
  /**
   * The message at `key` (`"checkout.items"`), untyped, for a template. A
   * key no catalogue has is shown as itself.
   */
  <TValue>(key: string, args?: Readonly<Record<string, TValue>>): string;
}

/** One locale's text and formatters. */
export interface LocaleText {
  /** The locale (a canonical tag). */
  readonly locale: string;
  /** Its writing direction. */
  readonly dir: TextDirection;
  /** Its formatters: numbers, sizes, percentages, durations, dates, relative times, lists and units, on the platform's `Intl`. */
  readonly format: Formats;
  /**
   * A message's text: `t(CHECKOUT.items, { count: 3 })`, or
   * `t("checkout.items", { count: 3 })` for a template. Bound: it can be
   * passed around on its own.
   */
  readonly t: TextFunction;
  /**
   * A message with tags as a list of text and nodes: each tag rendered by
   * the function of its name in `args`, given the tag's content
   * (`rich(CHECKOUT.terms, { link: (children) => <a href="/terms">{children}</a> })`).
   * In a right-to-left locale each value is wrapped in Unicode isolation
   * marks. Bound, like {@link LocaleText.t}.
   */
  readonly rich: {
    <S extends string, Node>(
      message: EnglishEntry<string, S>,
      args: RichValues<S, Node>,
    ): (string | Node)[];
    <S extends string, Node>(
      message: EnglishEntry<string, S>,
      args: RichValues<S, Node> & RichNodeSite<Node>,
    ): (string | Node)[];
  };
}

/** The isolation marks a value of a right-to-left sentence is wrapped in, in text. */
const ISOLATE = (value: string): string => `\u2068${value}\u2069`;

/**
 * Whether a rich call's argument is a tag's renderer: a function, given
 * the tag's content. Its signature cannot be checked at run time; the
 * call's types ask for it.
 */
function isRenderer<Node>(value: unknown): value is RichRenderer<Node> {
  return typeof value === "function";
}

/** A {@link LocaleText} and the hold to swap its formatter. */
export interface LocaleTextHandle {
  /** The text. */
  readonly text: LocaleText;
  /** Formats with `formatter` from now on. */
  readonly swap: (formatter: Translator) => void;
  /** The current formatter, telling `onUse` each key it formats: what `./react`'s hooks format with. */
  readonly translator: Translator;
}

/** Told each key a text formats, with its English: how a missing translation is noticed. */
export type UseHook = (key: string, english: string) => void;

/**
 * A {@link LocaleText} over `formatter`, reading a key's English from
 * `english` when it is given as a string, and telling `onUse` each key it
 * formats, when given.
 */
export function createLocaleText(
  formatter: Translator,
  english: ReadonlyMap<string, string>,
  onUse?: UseHook,
): LocaleTextHandle {
  let current = formatter;
  function t<S extends string>(
    message: EnglishEntry<string, S>,
    ...args: MessageArgsParam<S>
  ): string;
  function t<TValue>(
    key: string,
    args?: Readonly<Record<string, TValue>>,
  ): string;
  function t<TValue>(
    message: EnglishEntry | string,
    args?: Readonly<Record<string, TValue>>,
  ): string {
    if (typeof message === "string") {
      const source = english.get(message);
      if (source === undefined) return message;
      onUse?.(message, source);
      return current.text(message, source, args);
    }
    onUse?.(message.key, message.message);
    return current.text(message.key, message.message, args);
  }
  function rich<S extends string, Node>(
    message: EnglishEntry<string, S>,
    args: RichValues<S, Node>,
  ): (string | Node)[] {
    return richOf(message, args);
  }
  /** {@link rich}, over its arguments as a record: each tag's renderer is read by its name. */
  function richOf<Node, TValue>(
    message: EnglishEntry,
    args: Readonly<Record<string, TValue>>,
  ): (string | Node)[] {
    onUse?.(message.key, message.message);
    const render: FormatterRenderer<string | Node> = {
      tag: (name, children) => {
        const renderer = args[name];
        return isRenderer<Node>(renderer)
          ? renderer(children)
          : children.join("");
      },
      isolate: ISOLATE,
    };
    return current.rich(message.key, message.message, args, render);
  }
  const text: LocaleText = {
    get locale() {
      return current.locale;
    },
    get dir() {
      return current.dir;
    },
    get format() {
      return current.formats;
    },
    t,
    rich,
  };
  const translator: Translator = {
    get locale() {
      return current.locale;
    },
    get dir() {
      return current.dir;
    },
    get formats() {
      return current.formats;
    },
    text: (key, source, args) => {
      onUse?.(key, source);
      return current.text(key, source, args);
    },
    rich: (key, source, args, render) => {
      onUse?.(key, source);
      return current.rich(key, source, args, render);
    },
  };
  return {
    text,
    translator,
    swap: (next) => {
      current = next;
    },
  };
}
