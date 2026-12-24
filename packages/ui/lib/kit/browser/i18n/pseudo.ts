/**
 * The two pseudo-locales the tests use, made from the English with no
 * translator: `en-XA`, each letter accented, about 40% longer and between
 * `⟦ ⟧` (text on screen without the brackets is hard-coded; a clipped
 * bracket is a layout that does not stretch), and `ar-XB`, the English
 * mirrored in a right-to-left page (mirroring faults show without reading
 * Arabic). Arguments, plurals, selects and tags are kept: only literal text
 * changes. Browser-safe and pure: nothing done at load.
 */
import { parseMessage, printMessage } from "./parse";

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

/** `text` with each letter accented. */
function accent(text: string): string {
  let out = "";
  for (const char of text) out += ACCENTED[char] ?? char;
  return out;
}

/**
 * The pseudo-locale's version of an English ICU message, which parses and
 * takes the same arguments and tags.
 *
 * @throws A `SyntaxError` when the English does not parse.
 */
export function pseudoMessage(
  message: string,
  locale: typeof PSEUDO_ACCENTED | typeof PSEUDO_MIRRORED,
): string {
  const parts = parseMessage(message);
  if (locale === PSEUDO_MIRRORED) {
    return printMessage(parts, (text) =>
      text.trim() === "" ? text : `${RTL_OVERRIDE}${text}${POP_FORMATTING}`,
    );
  }
  let letters = 0;
  const body = printMessage(parts, (text) => {
    letters += text.length;
    return accent(text);
  });
  const padding = "·".repeat(Math.max(1, Math.ceil(letters * LENGTHEN)));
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
