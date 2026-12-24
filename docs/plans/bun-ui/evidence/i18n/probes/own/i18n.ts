/**
 * A sketch of the kit's own message layer (plan `../../../../i18n.md` §3), to
 * measure its size and prove its typing. Not product code.
 *
 * Messages are ICU MessageFormat strings (the subset the UIs need):
 * `{name}`, `{n, number}`, `{d, date, short|medium|long}`,
 * `{d, time, short}`, `{n, plural, =0 {…} one {# job} other {# jobs}}`,
 * `{n, selectordinal, …}`, `{s, select, a {…} other {…}}`, and `'` quoting.
 * Formatting is the platform's `Intl`: PluralRules, NumberFormat,
 * DateTimeFormat. Each message is parsed once, on first use, and cached.
 */

// ---- types: the parameters a message string needs ------------------------

type Ws = " " | "\n" | "\t";
type TrimL<S extends string> = S extends `${Ws}${infer R}` ? TrimL<R> : S;
type TrimR<S extends string> = S extends `${infer R}${Ws}` ? TrimR<R> : S;
type Trim<S extends string> = TrimL<TrimR<S>>;

/** Whether `S` is an argument name (no space, comma, brace or `#`). */
type IsName<S extends string> = S extends ""
  ? false
  : S extends `${string}${" " | "," | "{" | "}" | "#" | "'"}${string}`
    ? false
    : true;

/** Splits `S` (just after a `{`) at its matching `}`: [inside, after]. */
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

/** The branches of a plural or select (`one {…} other {…}`): their keys and nested arguments. */
type Branches<
  S extends string,
  Keys extends string = never,
  Acc = unknown,
> = TrimL<S> extends `${infer Key}{${infer Rest}`
  ? Balanced<Rest> extends [infer Inside extends string, infer After extends string]
    ? Branches<After, Keys | Trim<Key>, Acc & Args<Inside>>
    : never
  : { keys: Keys; args: Acc };

type ValueOf<Kind extends string, Inside extends string> = Kind extends
  | "plural"
  | "selectordinal"
  | "number"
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
        ? (Rest extends `${infer Kind},${infer Inside}`
            ? Trim<Kind> extends "plural" | "selectordinal" | "select"
              ? { [K in Trim<Name>]: ValueOf<Trim<Kind>, Inside> } &
                  (Branches<Inside> extends { args: infer A } ? A : unknown)
              : { [K in Trim<Name>]: ValueOf<Trim<Kind>, Inside> }
            : { [K in Trim<Name>]: ValueOf<Trim<Rest>, ""> })
        : unknown
      : unknown;

/** Every argument of message `S`. `'{'` quoting is not modelled (the kit's strings never quote a brace). */
export type Args<S extends string> = S extends `${string}{${infer Rest}`
  ? Balanced<Rest> extends [infer Body extends string, infer After extends string]
    ? ArgOf<Body> & Args<After>
    : unknown
  : unknown;

type Simplify<T> = { [K in keyof T]: T[K] } & {};

/** `t(key)` when the message has no argument, `t(key, args)` when it has. */
export type ArgsParam<S extends string> = keyof Simplify<Args<S>> extends never
  ? []
  : [args: Simplify<Args<S>>];

/** A catalogue: message keys to ICU strings. */
export type Catalogue = Readonly<Record<string, string>>;

/** A translation of catalogue `M`: the same keys, any strings (checked at run time for argument parity). */
export type Translation<M extends Catalogue> = { readonly [K in keyof M]: string };

// ---- run time ------------------------------------------------------------

type Part =
  | string
  | { a: string; k?: undefined }
  | { a: string; k: "number" | "date" | "time"; s?: string }
  | {
      a: string;
      k: "plural" | "selectordinal" | "select";
      b: Record<string, Part[]>;
    };

/** Parses an ICU message into parts. Throws a `SyntaxError` naming the place. */
export function parse(message: string): Part[] {
  let i = 0;
  const parts = (inPlural: boolean, end: boolean): Part[] => {
    const out: Part[] = [];
    let text = "";
    while (i < message.length) {
      const c = message[i]!;
      if (c === "'") {
        if (message[i + 1] === "'") {
          text += "'";
          i += 2;
          continue;
        }
        const close = message.indexOf("'", i + 1);
        if ("{}#".includes(message[i + 1] ?? "") && close > 0) {
          text += message.slice(i + 1, close);
          i = close + 1;
          continue;
        }
        text += c;
        i++;
        continue;
      }
      if (c === "}") {
        if (!end) throw new SyntaxError(`Unmatched } at ${i}`);
        break;
      }
      if (c === "#" && inPlural) {
        if (text) out.push(text);
        text = "";
        out.push({ a: "#" });
        i++;
        continue;
      }
      if (c === "{") {
        if (text) out.push(text);
        text = "";
        i++;
        out.push(argument());
        continue;
      }
      text += c;
      i++;
    }
    if (end && message[i] !== "}") throw new SyntaxError("Unclosed {");
    if (text) out.push(text);
    return out;
  };
  const word = (): string => {
    while (/\s/.test(message[i] ?? "")) i++;
    const start = i;
    while (i < message.length && !/[\s,{}]/.test(message[i]!)) i++;
    return message.slice(start, i);
  };
  const argument = (): Part => {
    const a = word();
    while (/\s/.test(message[i] ?? "")) i++;
    if (message[i] === "}") {
      i++;
      return { a };
    }
    if (message[i] !== ",") throw new SyntaxError(`Expected , or } at ${i}`);
    i++;
    const k = word();
    while (/\s/.test(message[i] ?? "")) i++;
    if (k === "number" || k === "date" || k === "time") {
      let s: string | undefined;
      if (message[i] === ",") {
        i++;
        s = word();
        while (/\s/.test(message[i] ?? "")) i++;
      }
      if (message[i] !== "}") throw new SyntaxError(`Expected } at ${i}`);
      i++;
      return { a, k, s };
    }
    if (k !== "plural" && k !== "select" && k !== "selectordinal") {
      throw new SyntaxError(`Unknown argument type ${k}`);
    }
    if (message[i] !== ",") throw new SyntaxError(`Expected , at ${i}`);
    i++;
    const b: Record<string, Part[]> = {};
    for (;;) {
      const key = word();
      while (/\s/.test(message[i] ?? "")) i++;
      if (!key) break;
      if (message[i] !== "{") throw new SyntaxError(`Expected { at ${i}`);
      i++;
      b[key] = parts(k !== "select", true);
      i++;
      while (/\s/.test(message[i] ?? "")) i++;
      if (message[i] === "}") break;
    }
    if (!b.other) throw new SyntaxError(`${a}: an other branch is required`);
    i++;
    return { a, k, b };
  };
  return parts(false, false);
}

/** The argument names a message uses (for parity checks between translations). */
export function argumentNames(message: string): string[] {
  const names = new Set<string>();
  const walk = (parts: Part[]) => {
    for (const p of parts) {
      if (typeof p === "string" || p.a === "#") continue;
      names.add(p.a);
      if (p.k === "plural" || p.k === "select" || p.k === "selectordinal") {
        for (const branch of Object.values(p.b)) walk(branch);
      }
    }
  };
  walk(parse(message));
  return [...names].sort();
}

/**
 * ICU's named date and time styles, as intl-messageformat defines them (not
 * `Intl.DateTimeFormat`'s `dateStyle`, which differs in some locales: Arabic
 * `medium` is numeric there and a month name here).
 */
const STYLES: Record<"date" | "time", Record<string, Intl.DateTimeFormatOptions>> = {
  date: {
    short: { month: "numeric", day: "numeric", year: "2-digit" },
    medium: { month: "short", day: "numeric", year: "numeric" },
    long: { month: "long", day: "numeric", year: "numeric" },
    full: { weekday: "long", month: "long", day: "numeric", year: "numeric" },
  },
  time: {
    short: { hour: "numeric", minute: "numeric" },
    medium: { hour: "numeric", minute: "numeric", second: "numeric" },
    long: { hour: "numeric", minute: "numeric", second: "numeric", timeZoneName: "short" },
    full: { hour: "numeric", minute: "numeric", second: "numeric", timeZoneName: "short" },
  },
};

/** A formatter bound to one locale: its message cache and its `Intl` objects, built once. */
export interface Translator<M extends Catalogue> {
  readonly locale: string;
  readonly dir: "ltr" | "rtl";
  t<K extends keyof M & string>(key: K, ...args: ArgsParam<M[K]>): string;
}

const RTL = new Set(["ar", "fa", "he", "ur", "ps", "sd", "yi", "dv", "ckb"]);

/** The writing direction of a locale: `Intl.Locale`'s text info where the engine has it, else a short list. */
export function directionOf(locale: string): "ltr" | "rtl" {
  const l = new Intl.Locale(locale) as Intl.Locale & {
    getTextInfo?: () => { direction: string };
    textInfo?: { direction: string };
  };
  const info = l.getTextInfo?.() ?? l.textInfo;
  if (info) return info.direction === "rtl" ? "rtl" : "ltr";
  return RTL.has(l.language) ? "rtl" : "ltr";
}

export function createTranslator<M extends Catalogue>(
  locale: string,
  base: M,
  ...layers: Partial<Record<keyof M, string>>[]
): Translator<M> {
  const parsed = new Map<string, Part[]>();
  const cardinal = new Intl.PluralRules(locale);
  const ordinal = new Intl.PluralRules(locale, { type: "ordinal" });
  const number = new Intl.NumberFormat(locale);
  const dates = new Map<string, Intl.DateTimeFormat>();
  const dateFormat = (kind: "date" | "time", style = "medium") => {
    const key = `${kind}:${style}`;
    let f = dates.get(key);
    if (!f) {
      f = new Intl.DateTimeFormat(locale, STYLES[kind][style] ?? STYLES[kind].medium);
      dates.set(key, f);
    }
    return f;
  };
  const render = (
    parts: Part[],
    args: Record<string, unknown>,
    hash?: number,
  ): string => {
    let out = "";
    for (const p of parts) {
      if (typeof p === "string") {
        out += p;
        continue;
      }
      if (p.a === "#") {
        out += number.format(hash ?? 0);
        continue;
      }
      const v = args[p.a];
      switch (p.k) {
        case undefined:
          out += typeof v === "number" ? number.format(v) : String(v ?? `{${p.a}}`);
          break;
        case "number":
          out += number.format(Number(v));
          break;
        case "date":
        case "time":
          out += dateFormat(p.k, p.s).format(v as Date | number);
          break;
        case "select":
          out += render(p.b[String(v)] ?? p.b.other!, args, hash);
          break;
        default: {
          const n = Number(v);
          const exact = p.b[`=${n}`];
          const rules = p.k === "plural" ? cardinal : ordinal;
          out += render(exact ?? p.b[rules.select(n)] ?? p.b.other!, args, n);
        }
      }
    }
    return out;
  };
  return {
    locale,
    dir: directionOf(locale),
    t(key, ...rest) {
      let message: string | undefined;
      for (let l = layers.length - 1; l >= 0 && message === undefined; l--) {
        message = layers[l]![key];
      }
      message ??= base[key] ?? key;
      let parts = parsed.get(message);
      if (!parts) {
        parts = parse(message);
        parsed.set(message, parts);
      }
      return render(parts, (rest[0] ?? {}) as Record<string, unknown>);
    },
  };
}
