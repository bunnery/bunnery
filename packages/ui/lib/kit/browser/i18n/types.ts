/**
 * The types of the kit's message layer: what a host passes (`UiMessages`,
 * `UiLocaleOptions`), what a UI's config carries once they are checked
 * (`UiI18nConfig`), and the type-level reading of an ICU message, which makes
 * a wrong key, a missing or misspelled argument and a value of the wrong
 * type a compile error. Types only: nothing here exists at run time.
 */

/**
 * A host's messages, by locale and key: `{ fr: { "kit.locale.label":
 * "Langue" } }`. `K` is a UI's keys (each `/<ui>/browser` entry names its
 * own), so a misspelled key is a compile error; a locale's object may name
 * any of them, the rest falling back (see {@link UiLocaleOptions.messages}).
 */
export interface UiMessages<K extends string = string> {
  readonly [locale: string]: { readonly [P in K]?: string };
}

/**
 * The options every UI takes for its language (`jobsUi()`, `securityUi()`,
 * `docsUi()`, each mount and each embed). Every field is optional.
 */
export interface UiLocaleOptions<K extends string = string> {
  /**
   * The language: a BCP 47 tag (`"fr"`, `"pt-BR"`), or `"auto"` to choose it
   * from the reader (their choice in the language picker, the browser's
   * `Accept-Language` for a served page, the host's `localeSource` for a
   * mount, then the browser's languages). Default: `"auto"`.
   */
  locale?: "auto" | (string & {});
  /**
   * The language a missing message falls back to, before the English the UI
   * is written in. Default: `"en"`.
   */
  fallbackLocale?: string;
  /**
   * The languages offered: chosen among by `"auto"` and listed in the
   * language picker. Default: the built-in ones (English), each key of
   * `messages`, and `locale` when it is a tag.
   */
  locales?: readonly string[];
  /**
   * The host's messages, by locale and key, in ICU MessageFormat: one string
   * changed (`{ en: { "kit.locale.label": "Language" } }`) or a whole
   * language (`{ fr: frJson }`). A key a locale leaves out falls back to the
   * built-in translation, then the less specific tag (`pt` for `pt-BR`),
   * then `fallbackLocale`, then English. Default: none.
   */
  messages?: UiMessages<K>;
}

/** A writing direction. */
export type UiTextDirection = "ltr" | "rtl";

/**
 * The language options once checked, as a UI's config carries them (its
 * `i18n` field): what the app reads before its first render.
 */
export interface UiI18nConfig {
  /** The `locale` option as given: a canonical tag, or `"auto"`. */
  option: string;
  /**
   * The locale the page starts in: the option's tag, or, for `"auto"`, the
   * server's choice from `Accept-Language` (`fallbackLocale` without one).
   */
  locale: string;
  /** `locale`'s writing direction. */
  dir: UiTextDirection;
  /** The checked `fallbackLocale`, canonical. */
  fallbackLocale: string;
  /** The checked `locales`, canonical, in the order given (or the default's). */
  locales: readonly string[];
  /**
   * The host's messages the page starts with: those of `locale`, its less
   * specific tags and `fallbackLocale` (a mount carries all of them).
   */
  messages: UiMessages;
  /**
   * The path the host's messages of another locale are fetched from on a
   * switch (`<basePath>/i18n`, then `/<locale>.json`), or `null` when every
   * locale's are in `messages` already (a mount, an embed).
   */
  messagesPath: string | null;
}

// ---- The type-level reading of an ICU message -----------------------------

/** Whitespace the reading trims. */
type Space = " " | "\n" | "\t";

/** `S` without leading whitespace. */
type TrimStart<S extends string> = S extends `${Space}${infer R}`
  ? TrimStart<R>
  : S;

/** `S` without trailing whitespace. */
type TrimEnd<S extends string> = S extends `${infer R}${Space}`
  ? TrimEnd<R>
  : S;

/** `S` without surrounding whitespace. */
type Trim<S extends string> = TrimStart<TrimEnd<S>>;

/** Whether `S` is an argument name: not empty, and no space, comma, brace, `#` or quote. */
type IsName<S extends string> = S extends ""
  ? false
  : S extends `${string}${Space | "," | "{" | "}" | "#" | "'"}${string}`
    ? false
    : true;

/** Splits `S`, read just after a `{`, at its matching `}`: `[inside, after]`. */
type Balanced<
  S extends string,
  Depth extends unknown[] = [],
  Acc extends string = "",
> = S extends `${infer C}${infer R}`
  ? C extends "}"
    ? Depth extends [unknown, ...infer D]
      ? Balanced<R, D, `${Acc}}`>
      : [Acc, R]
    : C extends "{"
      ? Balanced<R, [unknown, ...Depth], `${Acc}{`>
      : Balanced<R, Depth, `${Acc}${C}`>
  : [Acc, ""];

/** The branches of a plural or select (`one {…} other {…}`): their selectors and nested arguments. */
type Branches<S extends string, Keys extends string = never, Acc = unknown> =
  TrimStart<S> extends `${infer Key}{${infer Rest}`
    ? Balanced<Rest> extends [
        infer Inside extends string,
        infer After extends string,
      ]
      ? Branches<After, Keys | Trim<Key>, Acc & MessageArgs<Inside>>
      : never
    : { keys: Keys; args: Acc };

/** The value an argument of `Kind` takes. */
type ValueOf<Kind extends string, Inside extends string> = Kind extends
  "plural" | "selectordinal" | "number"
  ? number
  : Kind extends "date" | "time"
    ? Date | number
    : Kind extends "select"
      ? Branches<Inside> extends { keys: infer K extends string }
        ? "other" extends K
          ? Exclude<K, "other"> | (string & {})
          : K
        : string
      : never;

/** The arguments one `{…}` body declares, nested ones included. */
type ArgOf<Body extends string> =
  IsName<Trim<Body>> extends true
    ? { [K in Trim<Body>]: string | number }
    : Body extends `${infer Name},${infer Rest}`
      ? IsName<Trim<Name>> extends true
        ? Rest extends `${infer Kind},${infer Inside}`
          ? Trim<Kind> extends "plural" | "selectordinal" | "select"
            ? {
                [K in Trim<Name>]: ValueOf<Trim<Kind>, Inside>;
              } & (Branches<Inside> extends { args: infer A } ? A : unknown)
            : { [K in Trim<Name>]: ValueOf<Trim<Kind>, Inside> }
          : { [K in Trim<Name>]: ValueOf<Trim<Rest>, ""> }
        : unknown
      : unknown;

/**
 * Every argument of message `S`, by name, with the type its value takes:
 * `{name}` a string or a number, `{n, number}` and a plural's count a
 * number, `{at, date}` a `Date` or a number, a select's value one of its
 * selectors (any string when it has `other`). Quoting with `'` is not read
 * here, so a message quoting a brace types as if it did not.
 */
export type MessageArgs<S extends string> = S extends `${string}{${infer Rest}`
  ? Balanced<Rest> extends [
      infer Body extends string,
      infer After extends string,
    ]
    ? ArgOf<Body> & MessageArgs<After>
    : unknown
  : unknown;

/** Flattens an intersection into one object type. */
type Simplify<T> = { [K in keyof T]: T[K] } & {};

/** The rest parameter of a call taking message `S`'s arguments: none, or one object of them. */
export type MessageArgsParam<S extends string> = keyof Simplify<
  MessageArgs<S>
> extends never
  ? []
  : [args: Simplify<MessageArgs<S>>];

/** A letter, the first character of a tag's name. */
type Letter =
  | "a"
  | "b"
  | "c"
  | "d"
  | "e"
  | "f"
  | "g"
  | "h"
  | "i"
  | "j"
  | "k"
  | "l"
  | "m"
  | "n"
  | "o"
  | "p"
  | "q"
  | "r"
  | "s"
  | "t"
  | "u"
  | "v"
  | "w"
  | "x"
  | "y"
  | "z"
  | "A"
  | "B"
  | "C"
  | "D"
  | "E"
  | "F"
  | "G"
  | "H"
  | "I"
  | "J"
  | "K"
  | "L"
  | "M"
  | "N"
  | "O"
  | "P"
  | "Q"
  | "R"
  | "S"
  | "T"
  | "U"
  | "V"
  | "W"
  | "X"
  | "Y"
  | "Z";

/** The names of the tags message `S` opens (`<link>…</link>` gives `"link"`). */
export type MessageTags<S extends string> = S extends `${string}<${infer Rest}`
  ? Rest extends `${infer Name}>${infer After}`
    ? Name extends `${Letter}${string}`
      ? Name extends `${string}${Space | "/" | "{" | "<"}${string}`
        ? MessageTags<Rest>
        : Name | MessageTags<After>
      : MessageTags<Rest>
    : never
  : never;

/** Whether message `S` has tags, which only a rich call renders. */
export type HasTags<S extends string> = [MessageTags<S>] extends [never]
  ? false
  : true;

/** The keys of catalogue `M` whose messages have no tags: what a plain `t()` takes. */
export type PlainKeys<M extends Readonly<Record<string, string>>> = {
  [K in keyof M & string]: HasTags<M[K]> extends true ? never : K;
}[keyof M & string];

/**
 * The second argument of a rich call for message `S`: its arguments, and a
 * renderer per tag, given the children as `Node` and returning a `Node`.
 */
export type RichArgs<S extends string, Node> = Simplify<
  MessageArgs<S> & {
    [T in MessageTags<S>]: (children: Node) => Node;
  }
>;
