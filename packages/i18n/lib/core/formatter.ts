/**
 * The formatter: one locale's message lookup and formatting. A message is
 * looked up by its full key (`checkout.items`) along the layers it was
 * given (the app's translations of the locale, a package's built-in ones,
 * its less specific tags and the fallback locale, most specific first),
 * then the English the code declares. Each message is parsed once
 * and each `Intl` object built once per translator; a call is then a map
 * lookup and string concatenation. Browser-safe and pure: nothing done at
 * load.
 */
import type { MessagePart } from "./parse";
import type { TextDirection } from "./types";
import type { Formats } from "./formats";
import { createFormats } from "./formats";
import { localeDirection } from "./locale";
import { PART, messageShape, parseMessage } from "./parse";
import { readErrorMessage } from "./read";

/** First-strong isolate and pop directional isolate: what keeps a value's own direction inside a right-to-left sentence. */
export const ISOLATE_START = "\u2068";

/** Ends {@link ISOLATE_START}. */
export const ISOLATE_END = "\u2069";

/** One layer of translations: messages by full key. */
export type MessageLayer = Readonly<Record<string, string | undefined>>;

/** Inputs to {@link createTranslator}. */
export interface TranslatorOptions {
  /** The locale (a canonical tag): plurals, numbers and dates follow it. */
  locale: string;
  /** Translations by full key, most specific first; a key none has is the English given at the call. Default: none. */
  layers?: readonly MessageLayer[];
  /**
   * Told once per key when a translation is unusable (it does not parse, or
   * names an argument or tag the English does not have); the lookup then
   * goes on to the next layer, and finally the English. Default: none.
   */
  warn?: <TValue>(
    message: string,
    details: Readonly<Record<string, TValue>>,
  ) => void;
  /** Who the warnings are from: their first words. Default: `"@bunnery/i18n"`. */
  name?: string;
}

/** How a rich message's tags and isolated values become nodes. */
export interface RichRenderer<Node> {
  /** Renders a tag of the message with its rendered children. */
  tag: (name: string, children: readonly (string | Node)[]) => Node;
  /** Renders an interpolated value inside a right-to-left sentence (`<bdi>`). */
  isolate: (value: string) => Node;
}

/** One locale's messages and formats. */
export interface Translator {
  /** The locale. */
  readonly locale: string;
  /** Its writing direction. */
  readonly dir: TextDirection;
  /** Its formatters. */
  readonly formats: Formats;
  /** The message at `key` (its English `english` when no layer has it) formatted with `args`, as text. */
  text: <TValue>(
    key: string,
    english: string,
    args?: Readonly<Record<string, TValue>>,
  ) => string;
  /**
   * The same as a list of text and nodes: each tag through `render.tag`
   * (called with the tag's name, so `args[name]` need not be a function
   * here), each value of a right-to-left sentence through `render.isolate`.
   */
  rich: <Node, TValue>(
    key: string,
    english: string,
    args: Readonly<Record<string, TValue>>,
    render: RichRenderer<Node>,
  ) => (string | Node)[];
}

/**
 * ICU's named date and time styles, as intl-messageformat defines them (not
 * `Intl.DateTimeFormat`'s `dateStyle`, which differs in some locales).
 */
const DATE_OPTIONS: Readonly<Record<string, Intl.DateTimeFormatOptions>> = {
  short: { month: "numeric", day: "numeric", year: "2-digit" },
  medium: { month: "short", day: "numeric", year: "numeric" },
  long: { month: "long", day: "numeric", year: "numeric" },
  full: { weekday: "long", month: "long", day: "numeric", year: "numeric" },
};

/** ICU's named time styles; `{at, time}` with none is `medium`. */
const TIME_OPTIONS: Readonly<Record<string, Intl.DateTimeFormatOptions>> = {
  short: { hour: "numeric", minute: "numeric" },
  medium: { hour: "numeric", minute: "numeric", second: "numeric" },
  long: {
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    timeZoneName: "short",
  },
  full: {
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    timeZoneName: "short",
  },
};

/** The number styles: `integer` and `percent` as intl-messageformat's, `compact` its notation. */
const NUMBER_OPTIONS: Readonly<Record<string, Intl.NumberFormatOptions>> = {
  integer: { maximumFractionDigits: 0 },
  percent: { style: "percent" },
  compact: { notation: "compact" },
};

/** Parsed messages, by their text: shared by every translator, since a text parses the same in any locale. */
const parsedMessages = new Map<string, readonly MessagePart[]>();

/** Parses a message once per process. @throws A `SyntaxError` for a message that does not parse. */
export function parsed(message: string): readonly MessagePart[] {
  let parts = parsedMessages.get(message);
  if (parts === undefined) {
    parts = parseMessage(message);
    parsedMessages.set(message, parts);
  }
  return parts;
}

/**
 * Why `translation` cannot stand for `english`, or `undefined` when it can:
 * it parses, and uses no argument or tag the English does not have.
 */
export function translationProblem(
  english: string,
  translation: string,
): string | undefined {
  let theirs: readonly MessagePart[];
  try {
    theirs = parsed(translation);
  } catch (error) {
    return readErrorMessage(error);
  }
  return shapeProblem(parsed(english), theirs);
}

/**
 * Why the parsed `translation` cannot stand for the parsed `english`, or
 * `undefined` when it can: it uses no argument or tag the English does not
 * have. Caches nothing, for a check of many messages shown once.
 */
export function shapeProblem(
  english: readonly MessagePart[],
  translation: readonly MessagePart[],
): string | undefined {
  const ours = messageShape(english);
  const shape = messageShape(translation);
  for (const name of shape.args.keys()) {
    if (!ours.args.has(name)) {
      return `it names {${name}}, which the English message does not have`;
    }
  }
  for (const name of shape.tags) {
    if (!ours.tags.has(name)) {
      return `it has the tag <${name}>, which the English message does not have`;
    }
  }
  return undefined;
}

/** A key's message, once looked up. */
interface ResolvedMessage {
  /** The English it was looked up with. */
  readonly english: string;
  /** The parts it resolved to. */
  readonly parts: readonly MessagePart[];
}

/** A translator for one locale (see the module's description). */
export function createTranslator(options: TranslatorOptions): Translator {
  const { locale, layers = [], warn, name = "@bunnery/i18n" } = options;
  const dir = localeDirection(locale);
  const isolate = dir === "rtl";
  const formats = createFormats(locale);
  let cardinal: Intl.PluralRules | undefined;
  let ordinal: Intl.PluralRules | undefined;
  let plainNumber: Intl.NumberFormat | undefined;
  const numbers = new Map<string, Intl.NumberFormat>();
  const dates = new Map<string, Intl.DateTimeFormat>();
  const numberFormat = (style: string): Intl.NumberFormat => {
    if (style === "") return (plainNumber ??= new Intl.NumberFormat(locale));
    let found = numbers.get(style);
    if (found === undefined) {
      found = new Intl.NumberFormat(locale, NUMBER_OPTIONS[style]);
      numbers.set(style, found);
    }
    return found;
  };
  const dateFormat = (kind: number, style: string): Intl.DateTimeFormat => {
    const key = `${kind}${style}`;
    let found = dates.get(key);
    if (found === undefined) {
      found = new Intl.DateTimeFormat(
        locale,
        kind === PART.date
          ? style === ""
            ? undefined
            : DATE_OPTIONS[style]
          : TIME_OPTIONS[style === "" ? "medium" : style],
      );
      dates.set(key, found);
    }
    return found;
  };
  const pluralCategory = (kind: number, value: number): string =>
    kind === PART.plural
      ? (cardinal ??= new Intl.PluralRules(locale)).select(value)
      : (ordinal ??= new Intl.PluralRules(locale, { type: "ordinal" })).select(
          value,
        );

  // The parts each key resolved to, the first time it was asked (with the
  // English it was asked with: a key's English is fixed in the code).
  const resolved = new Map<string, ResolvedMessage>();
  const partsOf = (key: string, english: string): readonly MessagePart[] => {
    const found = resolved.get(key);
    if (found !== undefined && found.english === english) return found.parts;
    let parts: readonly MessagePart[] | undefined;
    for (const layer of layers) {
      const candidate = layer[key];
      if (typeof candidate !== "string" || candidate === "") continue;
      if (candidate === english) break;
      const problem = translationProblem(english, candidate);
      if (problem === undefined) {
        parts = parsed(candidate);
        break;
      }
      warn?.(`${name}: the ${locale} message ${key} is not used: ${problem}`, {
        locale,
        key,
      });
    }
    parts ??= parsed(english);
    resolved.set(key, { english, parts });
    return parts;
  };

  /** The branch of a plural or select for `value`. */
  const branchOf = <TValue>(
    each: MessagePart,
    value: TValue,
  ): readonly MessagePart[] => {
    const branches = each.branches!;
    if (each.kind === PART.select) {
      return branches.get(String(value)) ?? branches.get("other")!;
    }
    const count = Number(value);
    return (
      branches.get(`=${count}`) ??
      branches.get(pluralCategory(each.kind, count)) ??
      branches.get("other")!
    );
  };

  /** A formatted value that is not text or a nested message. */
  const valueText = <TValue>(each: MessagePart, value: TValue): string => {
    switch (each.kind) {
      case PART.argument:
        return typeof value === "string"
          ? value
          : typeof value === "number" || typeof value === "bigint"
            ? String(value)
            : value === undefined
              ? `{${each.text}}`
              : // As intl-messageformat writes any other value.
                String(value);
      case PART.number:
        return numberFormat(each.style).format(Number(value));
      default:
        // As `format()` reads its argument: a `Date` or a number, nothing
        // for now, and anything else as a number.
        return dateFormat(each.kind, each.style).format(
          value instanceof Date || typeof value === "number"
            ? value
            : value === undefined
              ? undefined
              : Number(value),
        );
    }
  };

  const renderText = <TValue>(
    parts: readonly MessagePart[],
    args: Readonly<Record<string, TValue>>,
    count: number | undefined,
  ): string => {
    let out = "";
    for (const each of parts) {
      switch (each.kind) {
        case PART.text:
          out += each.text;
          break;
        case PART.pound:
          if (count !== undefined) out += numberFormat("").format(count);
          break;
        case PART.argument: {
          const text = valueText(each, args[each.text]);
          out += isolate ? `${ISOLATE_START}${text}${ISOLATE_END}` : text;
          break;
        }
        case PART.number:
        case PART.date:
        case PART.time:
          out += valueText(each, args[each.text]);
          break;
        case PART.tag:
          out += renderText(each.children!, args, count);
          break;
        case PART.select:
          out += renderText(branchOf(each, args[each.text]), args, undefined);
          break;
        default:
          out += renderText(
            branchOf(each, args[each.text]),
            args,
            Number(args[each.text]),
          );
      }
    }
    return out;
  };

  function renderRich<Node, TValue>(
    parts: readonly MessagePart[],
    args: Readonly<Record<string, TValue>>,
    count: number | undefined,
    render: RichRenderer<Node>,
    out: (string | Node)[],
  ): (string | Node)[] {
    const push = (text: string): void => {
      const last = out.length - 1;
      const previous = out[last];
      if (last >= 0 && typeof previous === "string") {
        out[last] = `${previous}${text}`;
      } else if (text !== "") out.push(text);
    };
    for (const each of parts) {
      switch (each.kind) {
        case PART.text:
          push(each.text);
          break;
        case PART.pound:
          if (count !== undefined) push(numberFormat("").format(count));
          break;
        case PART.argument: {
          const text = valueText(each, args[each.text]);
          if (isolate) out.push(render.isolate(text));
          else push(text);
          break;
        }
        case PART.number:
        case PART.date:
        case PART.time:
          push(valueText(each, args[each.text]));
          break;
        case PART.tag:
          out.push(
            render.tag(
              each.text,
              renderRich(each.children!, args, count, render, []),
            ),
          );
          break;
        case PART.select:
          renderRich(
            branchOf(each, args[each.text]),
            args,
            undefined,
            render,
            out,
          );
          break;
        default:
          renderRich(
            branchOf(each, args[each.text]),
            args,
            Number(args[each.text]),
            render,
            out,
          );
      }
    }
    return out;
  }

  /** Nothing, for a message with no arguments. */
  const none: Readonly<Record<string, never>> = Object.freeze({});

  return {
    locale,
    dir,
    formats,
    text: (key, english, args = none) =>
      renderText(partsOf(key, english), args, undefined),
    rich: (key, english, args, render) =>
      renderRich(partsOf(key, english), args, undefined, render, []),
  };
}
