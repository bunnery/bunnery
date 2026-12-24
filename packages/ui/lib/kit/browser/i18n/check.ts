/**
 * Checking the language options: the shape a mount checks at once, and the
 * full check of a host's messages against a UI's table of keys, which the
 * server functions run at start and `checkMessages()` runs in a host's own
 * test (@bunnery/i18n's, re-exported here). Browser-safe and pure: nothing
 * done at load.
 */
import type { UiLocaleOptions, UiMessages } from "./types";
import { isRecord } from "@bunnery/i18n/lib/core/check";
import { canonicalLocale } from "./locale";

export type { MessageEntry, MessageTable } from "@bunnery/i18n/lib/core/check";
export { messagesProblems } from "@bunnery/i18n/lib/core/check";

/** The language options of a mount or an embed, checked for shape: each locale canonical, `messages` as given. */
export interface MountLocale {
  /** `"auto"`, or the option's canonical tag. */
  locale: string;
  /** The canonical `fallbackLocale`. */
  fallbackLocale: string;
  /** The canonical `locales`, or `undefined` for the default. */
  locales: readonly string[] | undefined;
  /** The host's messages, keys canonical. */
  messages: UiMessages;
}

/**
 * Checks the shape of a mount's or an embed's language options, at once:
 * `locale` `"auto"` or a tag, `fallbackLocale` a tag, `locales` an array of
 * tags, `messages` an object of locales, each an object of strings. Each
 * message's ICU and arguments are checked when it is first shown, where a
 * bad one is warned about once and not used.
 *
 * @throws A `TypeError` naming `fn` and the option.
 */
export function resolveMountLocale(
  options: UiLocaleOptions,
  fn: string,
): MountLocale {
  const tag = (value: unknown, what: string, or = ""): string => {
    const canonical = canonicalLocale(value);
    if (canonical === undefined) {
      throw new TypeError(`${fn}: ${what} must be ${or}a BCP 47 language tag`);
    }
    return canonical;
  };
  const locale =
    options.locale === undefined || options.locale === "auto"
      ? "auto"
      : tag(options.locale, "locale", `"auto" or `);
  const fallbackLocale =
    options.fallbackLocale === undefined
      ? "en"
      : tag(options.fallbackLocale, "fallbackLocale");
  let locales: string[] | undefined;
  if (options.locales !== undefined) {
    if (!Array.isArray(options.locales) || options.locales.length === 0) {
      throw new TypeError(
        `${fn}: locales must be a non-empty array of language tags`,
      );
    }
    locales = [
      ...new Set(
        (options.locales as readonly unknown[]).map((each) =>
          tag(each, "each of locales"),
        ),
      ),
    ];
  }
  const messages: Record<string, Readonly<Record<string, string>>> = {};
  if (options.messages !== undefined) {
    if (!isRecord(options.messages)) {
      throw new TypeError(
        `${fn}: messages must be an object of locales, each an object of keys`,
      );
    }
    for (const [key, entries] of Object.entries(options.messages)) {
      const canonical = tag(
        key,
        `each locale of messages (${JSON.stringify(key)})`,
      );
      if (
        !isRecord(entries) ||
        !Object.values(entries).every(
          (value) => value === undefined || typeof value === "string",
        )
      ) {
        throw new TypeError(
          `${fn}: messages[${JSON.stringify(key)}] must be an object of strings`,
        );
      }
      messages[canonical] = {
        ...messages[canonical],
        ...(entries as Record<string, string>),
      };
    }
  }
  return { locale, fallbackLocale, locales, messages };
}

/**
 * The locales a UI offers: `locales` when given, else the built-in ones,
 * each locale of `messages`, and `locale` when it is a tag, each once.
 */
export function offeredLocales(
  given: readonly string[] | undefined,
  builtIn: readonly string[],
  messages: UiMessages,
  locale: string,
): string[] {
  if (given !== undefined) return [...given];
  return [
    ...new Set([
      ...builtIn,
      ...Object.keys(messages),
      ...(locale === "auto" ? [] : [locale]),
    ]),
  ];
}
