/**
 * The core's types: the writing direction, and the type-level reading of an
 * ICU message, which makes a wrong key, a missing or misspelled argument and
 * a value of the wrong type a compile error. Types only: nothing here exists
 * at run time.
 */

/** A writing direction: left to right, or right to left. */
export type TextDirection = "ltr" | "rtl";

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

/**
 * Message `S` without its quoted runs, read as the parser reads them: `'`
 * before `{`, `}`, `<` or `>` opens a run of literal text up to the next
 * lone `'` (a run left open runs to the end), `''` is one apostrophe, in a
 * run or out of one, and any other `'` is an apostrophe. The runs are
 * dropped, since they hold no argument and no tag. A `'#` is left as it is:
 * it quotes only inside a plural, and holds no brace or tag either way.
 */
type Unquoted<
  S extends string,
  Acc extends string = "",
> = S extends `${infer Head}'${infer Rest}`
  ? Rest extends `'${infer After}`
    ? Unquoted<After, `${Acc}${Head}'`>
    : Rest extends `${"{" | "}" | "<" | ">"}${string}`
      ? Unquoted<AfterQuoted<Rest>, `${Acc}${Head}`>
      : Unquoted<Rest, `${Acc}${Head}'`>
  : `${Acc}${S}`;

/** What follows the quoted run `S` starts: the text after its closing `'`, a `''` in it skipped. */
type AfterQuoted<S extends string> = S extends `${string}'${infer After}`
  ? After extends `'${infer Inner}`
    ? AfterQuoted<Inner>
    : After
  : "";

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

/**
 * The branches of a plural or select (`one {…} other {…}`): their selectors
 * and nested arguments. Read from `Branches<S, never, unknown>`: `Keys`
 * and `Acc` gather the selectors and the arguments as it goes.
 */
type Branches<S extends string, Keys extends string, Acc> =
  TrimStart<S> extends `${infer Key}{${infer Rest}`
    ? Balanced<Rest> extends [
        infer Inside extends string,
        infer After extends string,
      ]
      ? Branches<After, Keys | Trim<Key>, Acc & ArgsIn<Inside>>
      : never
    : { keys: Keys; args: Acc };

/** The value an argument of `Kind` takes. */
type ValueOf<Kind extends string, Inside extends string> = Kind extends
  "plural" | "selectordinal" | "number"
  ? number
  : Kind extends "date" | "time"
    ? Date | number
    : Kind extends "select"
      ? Branches<Inside, never, unknown> extends {
          keys: infer K extends string;
        }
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
              } & (Branches<Inside, never, unknown> extends { args: infer A }
                ? A
                : unknown)
            : { [K in Trim<Name>]: ValueOf<Trim<Kind>, Inside> }
          : { [K in Trim<Name>]: ValueOf<Trim<Rest>, ""> }
        : unknown
      : unknown;

/**
 * Every argument of message `S`, by name, with the type its value takes:
 * `{name}` a string or a number, `{n, number}` and a plural's count a
 * number, `{at, date}` a `Date` or a number, a select's value one of its
 * selectors (any string when it has `other`). A brace quoted with `'`
 * (`'{name}'`) is text, as the parser reads it, and declares nothing.
 */
export type MessageArgs<S extends string> = ArgsIn<Unquoted<S>>;

/** The arguments of message `S`, read once its quoted runs are gone. */
type ArgsIn<S extends string> = S extends `${string}{${infer Rest}`
  ? Balanced<Rest> extends [
      infer Body extends string,
      infer After extends string,
    ]
    ? ArgOf<Body> & ArgsIn<After>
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

/**
 * The names of the tags message `S` opens (`<link>…</link>` gives
 * `"link"`). A tag quoted with `'` (`'<id>'`) is text, as the parser reads
 * it, and opens nothing.
 */
export type MessageTags<S extends string> = TagsIn<Unquoted<S>>;

/** The tags of message `S`, read once its quoted runs are gone. */
type TagsIn<S extends string> = S extends `${string}<${infer Rest}`
  ? Rest extends `${infer Name}>${infer After}`
    ? Name extends `${Letter}${string}`
      ? Name extends `${string}${Space | "/" | "{" | "<"}${string}`
        ? TagsIn<Rest>
        : Name | TagsIn<After>
      : TagsIn<Rest>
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
