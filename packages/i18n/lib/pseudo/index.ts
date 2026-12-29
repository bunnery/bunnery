/**
 * `@bunnery/i18n/pseudo`: test languages made from the English with no
 * translator, to see a layout in a longer language (`en-XA`: each letter
 * accented, about 40% longer, between `⟦ ⟧`, so text on screen without the
 * brackets is text the catalogues do not hold) and in a right-to-left one
 * (`ar-XB`: the English mirrored). Arguments, plurals, selects and tags are
 * kept. Browser-safe; nothing runs at load.
 */
import {
  PSEUDO_ACCENTED,
  PSEUDO_MIRRORED,
  pseudoCatalogue,
} from "../core/pseudo";

/** The two pseudo-locales, `en-XA` and `ar-XB`. */
export const PSEUDO_LOCALES: readonly ("en-XA" | "ar-XB")[] = [
  PSEUDO_ACCENTED,
  PSEUDO_MIRRORED,
];

/**
 * A whole set of English messages, by full key, in a pseudo-locale: what an
 * instance takes as that locale's `messages`.
 *
 * ```ts
 * createI18n({ catalogues, locales: ["en", "en-XA"], messages: { "en-XA": pseudoMessages(english, "en-XA") } });
 * ```
 *
 * @throws A `TypeError` for another locale, and a `SyntaxError` for an
 *   English message that does not parse.
 */
export function pseudoMessages(
  english: Readonly<Record<string, string>>,
  locale: "en-XA" | "ar-XB",
): Record<string, string> {
  if (!PSEUDO_LOCALES.includes(locale)) {
    throw new TypeError(`pseudoMessages: locale must be en-XA or ar-XB`);
  }
  return pseudoCatalogue(english, locale);
}
