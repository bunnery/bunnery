/**
 * The ICU MessageFormat parser: the subset this package formats, read into
 * parts of one fixed shape, and printed back. Browser-safe and pure: nothing
 * done at load.
 *
 * The subset: text; `{name}`; `{n, number}` with the styles `integer`,
 * `percent` and `compact`; `{at, date}` and `{at, time}` with the styles
 * `short`, `medium`, `long` and `full`; `{n, plural, …}` and
 * `{n, selectordinal, …}` with `=N` selectors, the locale's categories and
 * `#`; `{s, select, …}`; tags (`<link>…</link>`); and `'` quoting. Each
 * plural and select needs an `other` branch. What it leaves out (`offset:`,
 * skeletons, other styles) is refused with the place, never guessed: the
 * rules are intl-messageformat's, which a test compares it with.
 */

/** What a part is. */
export const PART = {
  /** Literal text: `text` holds it. */
  text: 0,
  /** `{name}`: the value as text. */
  argument: 1,
  /** `{n, number, style}`. */
  number: 2,
  /** `{at, date, style}`. */
  date: 3,
  /** `{at, time, style}`. */
  time: 4,
  /** `{n, plural, …}`. */
  plural: 5,
  /** `{n, selectordinal, …}`. */
  selectordinal: 6,
  /** `{s, select, …}`. */
  select: 7,
  /** `#` inside a plural: its count, formatted. */
  pound: 8,
  /** `<name>…</name>`: `children` inside it. */
  tag: 9,
} as const;

/** One of {@link PART}'s values. */
export type PartKind = (typeof PART)[keyof typeof PART];

/**
 * One piece of a parsed message. Every part has every field, so the parts of
 * every message share one shape.
 */
export interface MessagePart {
  /** What it is. */
  readonly kind: PartKind;
  /** The literal text, the argument's name, or the tag's name. */
  readonly text: string;
  /** A number, date or time style (`"percent"`, `"short"`); `""` for none. */
  readonly style: string;
  /** A plural's or select's branches, by selector (`"=0"`, `"one"`, `"other"`); `null` otherwise. */
  readonly branches: ReadonlyMap<string, readonly MessagePart[]> | null;
  /** A tag's contents; `null` otherwise. */
  readonly children: readonly MessagePart[] | null;
}

/** The number styles the subset reads. */
export const NUMBER_STYLES: readonly string[] = [
  "integer",
  "percent",
  "compact",
];

/** The date and time styles the subset reads. */
export const DATE_STYLES: readonly string[] = [
  "short",
  "medium",
  "long",
  "full",
];

/** A part, made with every field. */
function part(
  kind: PartKind,
  text: string,
  style = "",
  branches: ReadonlyMap<string, readonly MessagePart[]> | null = null,
  children: readonly MessagePart[] | null = null,
): MessagePart {
  return { kind, text, style, branches, children };
}

/** Whether a character is whitespace, as ICU's pattern white space. */
function isSpace(char: string | undefined): boolean {
  return (
    char === " " ||
    char === "\t" ||
    char === "\n" ||
    char === "\r" ||
    char === "\u00A0" ||
    char === "\u200E" ||
    char === "\u200F" ||
    char === "\u2028" ||
    char === "\u2029"
  );
}

/** Whether a character is an ASCII letter. */
function isLetter(char: string | undefined): boolean {
  return (
    char !== undefined &&
    ((char >= "a" && char <= "z") || (char >= "A" && char <= "Z"))
  );
}

/** Whether a character may continue a tag's name. */
function isTagChar(char: string | undefined): boolean {
  return (
    isLetter(char) ||
    (char !== undefined && char >= "0" && char <= "9") ||
    char === "-" ||
    char === "_" ||
    char === "."
  );
}

/** Characters that end an argument's name or type. */
const SYNTAX = "{}#,'<>|=~:;\"/\\";

/**
 * Parses an ICU message into its parts.
 *
 * @throws A `SyntaxError` naming what is wrong and where (`at 12`).
 */
export function parseMessage(message: string): readonly MessagePart[] {
  let i = 0;
  const fail = (why: string): never => {
    throw new SyntaxError(`${why} at ${i} in "${message}"`);
  };
  const skipSpace = (): void => {
    while (isSpace(message[i])) i++;
  };
  /** A name: up to whitespace or syntax. */
  const word = (): string => {
    const start = i;
    while (
      i < message.length &&
      !isSpace(message[i]) &&
      !SYNTAX.includes(message[i]!)
    ) {
      i++;
    }
    return message.slice(start, i);
  };

  /** Reads a quoted run after `'`, or `undefined` when the quote is a literal apostrophe. */
  const quoted = (inPlural: boolean): string | undefined => {
    const next = message[i + 1];
    if (next === "'") {
      i += 2;
      return "'";
    }
    if (
      next === "{" ||
      next === "}" ||
      next === "<" ||
      next === ">" ||
      (next === "#" && inPlural)
    ) {
      i += 1;
      let text = message[i]!;
      i += 1;
      while (i < message.length) {
        const char = message[i]!;
        if (char === "'") {
          if (message[i + 1] === "'") {
            text += "'";
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        text += char;
        i += 1;
      }
      return text;
    }
    return undefined;
  };

  /**
   * The parts until the end, a `}` closing a branch (`level > 0`), or a
   * closing tag (`inTag`).
   */
  function parts(
    level: number,
    inPlural: boolean,
    inTag: boolean,
  ): MessagePart[] {
    const out: MessagePart[] = [];
    let text = "";
    const flush = (): void => {
      if (text !== "") out.push(part(PART.text, text));
      text = "";
    };
    while (i < message.length) {
      const char = message[i]!;
      if (char === "{") {
        flush();
        i += 1;
        out.push(argument(level, inTag));
        continue;
      }
      if (char === "}") {
        if (level > 0) break;
        text += char;
        i += 1;
        continue;
      }
      if (char === "#" && inPlural) {
        flush();
        out.push(part(PART.pound, "#"));
        i += 1;
        continue;
      }
      if (char === "<" && message[i + 1] === "/") {
        if (inTag) break;
        fail("A closing tag without its opening tag");
      }
      if (char === "<" && isLetter(message[i + 1])) {
        const read = tag(level, inPlural);
        if (read.kind === PART.text) {
          text += read.text;
        } else {
          flush();
          out.push(read);
        }
        continue;
      }
      if (char === "'") {
        const run = quoted(inPlural);
        if (run !== undefined) {
          text += run;
          continue;
        }
      }
      text += char;
      i += 1;
    }
    flush();
    return out;
  }

  /** A tag, read from its `<`. */
  function tag(level: number, inPlural: boolean): MessagePart {
    const start = i;
    i += 1;
    while (isTagChar(message[i])) i++;
    const name = message.slice(start + 1, i);
    skipSpace();
    if (message.startsWith("/>", i)) {
      i += 2;
      return part(PART.text, message.slice(start, i));
    }
    if (message[i] !== ">") fail(`The tag <${name} is not closed by >`);
    i += 1;
    const children = parts(level + 1, inPlural, true);
    if (!message.startsWith(`</${name}>`, i)) {
      fail(`The tag <${name}> has no </${name}>`);
    }
    i += name.length + 3;
    return part(PART.tag, name, "", null, children);
  }

  /** An argument, read after its `{`. */
  function argument(level: number, inTag: boolean): MessagePart {
    skipSpace();
    const name = word();
    if (name === "") fail("An argument without a name");
    skipSpace();
    if (message[i] === "}") {
      i += 1;
      return part(PART.argument, name);
    }
    if (message[i] !== ",") fail(`Expected , or } after {${name}`);
    i += 1;
    skipSpace();
    const type = word();
    skipSpace();
    if (type === "number" || type === "date" || type === "time") {
      let style = "";
      if (message[i] === ",") {
        i += 1;
        const close = message.indexOf("}", i);
        if (close < 0) fail(`The argument {${name}, ${type}} is not closed`);
        style = message.slice(i, close).trim();
        i = close;
        const allowed = type === "number" ? NUMBER_STYLES : DATE_STYLES;
        if (!allowed.includes(style)) {
          fail(
            `{${name}, ${type}, ${style}}: the style must be ${allowed.join(", ")}`,
          );
        }
      }
      if (message[i] !== "}") fail(`Expected } after {${name}, ${type}`);
      i += 1;
      return part(PART[type], name, style);
    }
    if (type !== "plural" && type !== "selectordinal" && type !== "select") {
      return fail(
        type === ""
          ? `{${name}, …}: an argument type is required`
          : `{${name}, ${type}}: the type must be number, date, time, plural, selectordinal or select`,
      );
    }
    if (message[i] !== ",") fail(`Expected , after {${name}, ${type}`);
    i += 1;
    skipSpace();
    if (message.startsWith("offset:", i)) {
      fail(`{${name}, ${type}}: offset is not supported`);
    }
    const branches = new Map<string, readonly MessagePart[]>();
    for (;;) {
      skipSpace();
      let selector: string;
      if (message[i] === "=" && type !== "select") {
        i += 1;
        const digits = word();
        if (!/^-?\d+(?:\.\d+)?$/.test(digits)) {
          fail(`{${name}, ${type}}: =${digits} is not a number`);
        }
        selector = `=${Number(digits)}`;
      } else {
        selector = word();
      }
      if (selector === "") break;
      if (branches.has(selector)) {
        fail(`{${name}, ${type}}: the selector ${selector} appears twice`);
      }
      skipSpace();
      if (message[i] !== "{") {
        fail(`{${name}, ${type}}: expected { after ${selector}`);
      }
      i += 1;
      branches.set(selector, parts(level + 1, type !== "select", inTag));
      if (message[i] !== "}") {
        fail(`{${name}, ${type}}: the ${selector} branch is not closed`);
      }
      i += 1;
    }
    skipSpace();
    if (!branches.has("other")) {
      fail(`{${name}, ${type}}: an other branch is required`);
    }
    if (message[i] !== "}") fail(`{${name}, ${type}} is not closed`);
    i += 1;
    return part(PART[type], name, "", branches);
  }

  const out = parts(0, false, false);
  if (i < message.length) fail("Unexpected text");
  return out;
}

/** The argument names and tag names a parsed message uses, nested ones included. */
export interface MessageShape {
  /** Each argument's name, with its kind (the first place it appears decides). */
  readonly args: ReadonlyMap<string, PartKind>;
  /** Each tag's name. */
  readonly tags: ReadonlySet<string>;
}

/** The argument and tag names of a parsed message. */
export function messageShape(parts: readonly MessagePart[]): MessageShape {
  const args = new Map<string, PartKind>();
  const tags = new Set<string>();
  const walk = (list: readonly MessagePart[]): void => {
    for (const each of list) {
      if (each.kind === PART.text || each.kind === PART.pound) continue;
      if (each.kind === PART.tag) {
        tags.add(each.text);
        walk(each.children!);
        continue;
      }
      if (!args.has(each.text)) args.set(each.text, each.kind);
      if (each.branches !== null) {
        for (const branch of each.branches.values()) walk(branch);
      }
    }
  };
  walk(parts);
  return { args, tags };
}

/** Quotes literal text for an ICU message, as {@link parseMessage} reads it back. */
function quote(text: string, inPlural: boolean): string {
  let out = "";
  for (const char of text) {
    if (char === "'") out += "''";
    else if (
      char === "{" ||
      char === "}" ||
      char === "<" ||
      char === ">" ||
      (char === "#" && inPlural)
    ) {
      out += `'${char}'`;
    } else out += char;
  }
  return out;
}

/**
 * Prints parts back as an ICU message that parses to the same parts. `edit`
 * rewrites each literal text on the way (the pseudo-locales).
 */
export function printMessage(
  parts: readonly MessagePart[],
  edit: (text: string) => string = (text) => text,
  inPlural = false,
): string {
  let out = "";
  for (const each of parts) {
    switch (each.kind) {
      case PART.text:
        out += quote(edit(each.text), inPlural);
        break;
      case PART.pound:
        out += "#";
        break;
      case PART.argument:
        out += `{${each.text}}`;
        break;
      case PART.number:
      case PART.date:
      case PART.time: {
        const type =
          each.kind === PART.number
            ? "number"
            : each.kind === PART.date
              ? "date"
              : "time";
        out += `{${each.text}, ${type}${each.style === "" ? "" : `, ${each.style}`}}`;
        break;
      }
      case PART.tag:
        out += `<${each.text}>${printMessage(each.children!, edit, inPlural)}</${each.text}>`;
        break;
      default: {
        const type =
          each.kind === PART.plural
            ? "plural"
            : each.kind === PART.selectordinal
              ? "selectordinal"
              : "select";
        const nested = each.kind !== PART.select;
        const branches = [...each.branches!]
          .map(
            ([selector, branch]) =>
              `${selector} {${printMessage(branch, edit, nested)}}`,
          )
          .join(" ");
        out += `{${each.text}, ${type}, ${branches}}`;
      }
    }
  }
  return out;
}
