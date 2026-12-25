/**
 * The two pseudo-locales the tests use, made from the English with no
 * translator: `en-XA`, each letter accented, about 40% longer and between
 * `⟦ ⟧` (text on screen without the brackets is hard-coded; a clipped
 * bracket is a layout that does not stretch), and `ar-XB`, the English
 * mirrored in a right-to-left page (mirroring faults show without reading
 * Arabic). Arguments, plurals, selects and tags are kept: only literal text
 * changes, and each plural and ordinal gains a branch, a copy of its
 * `other`, for every category the pseudo-locale's rules use that the
 * English lacks (`ar-XB` is read as Arabic, with `zero`, `two`, `few` and
 * `many`), so the result passes a translation's checks. Browser-safe and
 * pure: nothing done at load.
 */
import type { MessagePart } from "./parse";
import { categoriesOf } from "./check";
import { PART, parseMessage, printMessage } from "./parse";

/** The accented pseudo-locale. */
export const PSEUDO_ACCENTED = "en-XA";

/** The mirrored, right-to-left pseudo-locale. */
export const PSEUDO_MIRRORED = "ar-XB";

/** Both pseudo-locales. */
export const PSEUDO_LOCALES: readonly string[] = [
  PSEUDO_ACCENTED,
  PSEUDO_MIRRORED,
];

/** The opening mark of an `en-XA` message. */
export const PSEUDO_OPEN = "⟦";

/** The closing mark of an `en-XA` message. */
export const PSEUDO_CLOSE = "⟧";

/** Each ASCII letter's accented look-alike. */
const ACCENTED: Readonly<Record<string, string>> = {
  a: "á",
  b: "ƀ",
  c: "ċ",
  d: "ď",
  e: "é",
  f: "ƒ",
  g: "ĝ",
  h: "ĥ",
  i: "î",
  j: "ĵ",
  k: "ķ",
  l: "ļ",
  m: "ɱ",
  n: "ñ",
  o: "ö",
  p: "ƥ",
  q: "ʠ",
  r: "ŕ",
  s: "š",
  t: "ţ",
  u: "û",
  v: "ṽ",
  w: "ŵ",
  x: "ẋ",
  y: "ý",
  z: "ž",
  A: "Á",
  B: "Ɓ",
  C: "Ċ",
  D: "Ď",
  E: "É",
  F: "Ƒ",
  G: "Ĝ",
  H: "Ĥ",
  I: "Î",
  J: "Ĵ",
  K: "Ķ",
  L: "Ļ",
  M: "Ṁ",
  N: "Ñ",
  O: "Ö",
  P: "Ƥ",
  Q: "Ǫ",
  R: "Ŕ",
  S: "Š",
  T: "Ţ",
  U: "Û",
  V: "Ṽ",
  W: "Ŵ",
  X: "Ẋ",
  Y: "Ý",
  Z: "Ž",
};

/** The share of its literal length an `en-XA` message grows by. */
const LENGTHEN = 0.4;

/** Right-to-left override and pop directional formatting: what mirrors a run of `ar-XB` text. */
const RTL_OVERRIDE = "\u202E";

/** Ends {@link RTL_OVERRIDE}. */
const POP_FORMATTING = "\u202C";

/** The plural categories other than `other`, in CLDR's order: the order added branches are printed in. */
const CATEGORIES = ["zero", "one", "two", "few", "many"];

/**
 * `parts` with each plural and ordinal, nested ones included, given a
 * branch for every category `locale` gives a whole number below 200 that
 * it lacks: a copy of its `other`, which the formatter would pick for that
 * count anyway. A part with nothing missing is returned as it is.
 */
function withCategories(
  parts: readonly MessagePart[],
  locale: string,
): readonly MessagePart[] {
  return parts.map((each) => {
    if (each.children !== null) {
      return { ...each, children: withCategories(each.children, locale) };
    }
    if (each.branches === null) return each;
    const nested = new Map<string, readonly MessagePart[]>();
    for (const [selector, branch] of each.branches) {
      nested.set(selector, withCategories(branch, locale));
    }
    if (each.kind === PART.select) return { ...each, branches: nested };
    const needed = categoriesOf(locale, each.kind === PART.selectordinal);
    if (needed.every((category) => nested.has(category))) {
      return { ...each, branches: nested };
    }
    const other = nested.get("other")!;
    const branches = new Map<string, readonly MessagePart[]>();
    for (const [selector, branch] of nested) {
      if (selector.startsWith("=")) branches.set(selector, branch);
    }
    for (const category of CATEGORIES) {
      const branch =
        nested.get(category) ?? (needed.includes(category) ? other : undefined);
      if (branch !== undefined) branches.set(category, branch);
    }
    branches.set("other", other);
    return { ...each, branches };
  });
}

/** The length of every literal text in `parts`, each branch and tag's contents included. */
function literalLength(parts: readonly MessagePart[]): number {
  let length = 0;
  for (const each of parts) {
    if (each.kind === PART.text) length += each.text.length;
    if (each.children !== null) length += literalLength(each.children);
    if (each.branches !== null) {
      for (const branch of each.branches.values()) {
        length += literalLength(branch);
      }
    }
  }
  return length;
}

/** `text` with each letter accented. */
function accent(text: string): string {
  let out = "";
  for (const char of text) out += ACCENTED[char] ?? char;
  return out;
}

/**
 * The pseudo-locale's version of an English ICU message, which parses and
 * takes the same arguments and tags. Each plural and ordinal has a branch
 * for every category the pseudo-locale uses (those the English lacks are
 * copies of its `other`), so a check that reads `ar-XB` as Arabic accepts
 * it.
 *
 * @throws A `SyntaxError` when the English does not parse.
 */
export function pseudoMessage(
  message: string,
  locale: typeof PSEUDO_ACCENTED | typeof PSEUDO_MIRRORED,
): string {
  const english = parseMessage(message);
  const parts = withCategories(english, locale);
  if (locale === PSEUDO_MIRRORED) {
    return printMessage(parts, (text) =>
      text.trim() === "" ? text : `${RTL_OVERRIDE}${text}${POP_FORMATTING}`,
    );
  }
  const body = printMessage(parts, accent);
  // Lengthened by the English's own text: the copied branches add none.
  const padding = "·".repeat(
    Math.max(1, Math.ceil(literalLength(english) * LENGTHEN)),
  );
  return `${PSEUDO_OPEN}${body} ${padding}${PSEUDO_CLOSE}`;
}

/** A whole catalogue in a pseudo-locale: each message of `english` through {@link pseudoMessage}. */
export function pseudoCatalogue(
  english: Readonly<Record<string, string>>,
  locale: typeof PSEUDO_ACCENTED | typeof PSEUDO_MIRRORED,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, message] of Object.entries(english)) {
    out[key] = pseudoMessage(message, locale);
  }
  return out;
}
