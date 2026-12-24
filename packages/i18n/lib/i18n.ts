/**
 * `createI18n()`: the one object an app makes for its languages. It holds
 * the catalogues (the English and its keys), the locales offered, and each
 * locale's messages; it negotiates a request's locale, and gives one
 * {@link LocaleText} per locale, made once and reused by every request.
 * Browser-safe: nothing runs at load.
 */
import type { MessageLayer, Translator } from "./core/formatter";
import type { AnyCatalogue, CatalogueKeys, ReadCatalogues } from "./catalogues";
import type { LocaleText, LocaleTextHandle } from "./text";
import { isRecord, messagesProblems } from "./core/check";
import { createTranslator } from "./core/formatter";
import {
  canonicalLocale,
  localeChain,
  lookupLocale,
  parseAcceptLanguage,
} from "./core/locale";
import { parseJsonMessages, readCatalogues } from "./catalogues";
import { registerInternals } from "./internals";
import { createLocaleText } from "./text";

/**
 * What `messages[locale]` holds: the locale's messages by full key, as an
 * object or as its JSON text.
 */
export type MessagesSource<K extends string = string> =
  { readonly [P in K]?: string } | string;

/** The options of {@link createI18n}. Every field is optional. */
export interface I18nOptions<
  C extends readonly AnyCatalogue[] = readonly AnyCatalogue[],
> {
  /**
   * The app's catalogues, each made by `defineMessages()`: they make the
   * keys known, so `messages` is typed and checked against their English.
   * Default: none, which checks `messages` for shape and ICU only.
   */
  catalogues?: C;
  /**
   * The locales offered, as BCP 47 tags: what `negotiate()` chooses among.
   * English (`"en"`) and `fallbackLocale` are always offered. Default:
   * English, `fallbackLocale` and each locale of `messages`.
   */
  locales?: readonly string[];
  /**
   * The locale a message missing in the reader's locale (and its less
   * specific tags) is looked up in next, before the catalogues' English, and
   * the one `negotiate()` answers when nothing offered matches. Default:
   * `"en"`.
   */
  fallbackLocale?: string;
  /**
   * Each locale's messages by full key, in ICU MessageFormat: an object, or
   * its JSON text. One string (`{ en: { "checkout.total": "Sum: {amount}" } }`)
   * or a whole language. Each is checked against its English when the
   * instance is made. Default: none.
   */
  messages?: { readonly [locale: string]: MessagesSource<CatalogueKeys<C>> };
}

/** How {@link I18n.negotiate} chooses. */
export interface NegotiateOptions {
  /** A choice the reader made and the app stored (a cookie): it wins when it is offered. Default: none. */
  stored?: string | null;
}

/** An app's languages, made by {@link createI18n}. */
export interface I18n {
  /**
   * The locale to answer in: `options.stored` when it is offered, else the
   * first offered one an `Accept-Language` header asks for (RFC 4647
   * lookup), else the fallback locale.
   */
  negotiate: (
    header: string | null | undefined,
    options?: NegotiateOptions,
  ) => string;
  /**
   * The text of `locale` (an offered one, or the closest offered; the
   * fallback locale for one that is not offered): one object per locale,
   * made on first use and reused, never one per request.
   */
  forLocale: (locale: string) => LocaleText;
  /** Stops the instance: whatever it would load or translate later is not. */
  close: () => void;
}

/** The most distinct strings {@link I18n.forLocale} remembers the answer for. */
const MAX_REMEMBERED = 256;

/** Who the errors and warnings are from. */
const FN = "createI18n";

/** A locale's messages as checked: a layer. */
type Layer = Readonly<Record<string, string>>;

/**
 * Makes an app's languages (see {@link I18nOptions}).
 *
 * @throws A `TypeError` naming the option for one that is malformed, and
 * naming the locale and the key for a message that is not usable: a key no
 * catalogue has, ICU that does not parse, an argument or a tag its English
 * does not have, a plural without a category its locale uses.
 */
export function createI18n<const C extends readonly AnyCatalogue[] = []>(
  options: I18nOptions<C> = {},
): I18n {
  if (!isRecord(options)) {
    throw new TypeError(`${FN}: options must be an object`);
  }
  const read: ReadCatalogues | undefined =
    options.catalogues === undefined
      ? undefined
      : readCatalogues(options.catalogues, FN);
  const english = read?.english ?? new Map<string, string>();

  const fallbackLocale =
    options.fallbackLocale === undefined
      ? "en"
      : canonicalLocale(options.fallbackLocale);
  if (fallbackLocale === undefined) {
    throw new TypeError(`${FN}: fallbackLocale must be a BCP 47 language tag`);
  }

  // Each locale's messages, checked.
  const layers = new Map<string, Layer>();
  if (options.messages !== undefined) {
    if (!isRecord(options.messages)) {
      throw new TypeError(
        `${FN}: messages must be an object of locales, each an object of keys or its JSON text`,
      );
    }
    const parsed = parseJsonMessages(options.messages);
    const problems = [
      ...parsed.problems,
      ...messagesProblems(parsed.messages, read?.table, {
        english: read?.englishRecord,
      }),
    ];
    if (problems.length > 0) {
      throw new TypeError(`${FN}: ${problems.join("; ")}`);
    }
    for (const [tag, entries] of Object.entries(
      parsed.messages as Record<string, Layer>,
    )) {
      const canonical = canonicalLocale(tag)!;
      layers.set(canonical, { ...layers.get(canonical), ...entries });
    }
  }

  let offered: string[];
  if (options.locales === undefined) {
    offered = [...new Set(["en", fallbackLocale, ...layers.keys()])];
  } else {
    if (!Array.isArray(options.locales) || options.locales.length === 0) {
      throw new TypeError(
        `${FN}: locales must be a non-empty array of language tags`,
      );
    }
    const given = (options.locales as readonly unknown[]).map((each) => {
      const tag = canonicalLocale(each);
      if (tag === undefined) {
        throw new TypeError(
          `${FN}: each of locales must be a BCP 47 language tag (${JSON.stringify(each)} is not)`,
        );
      }
      return tag;
    });
    offered = [...new Set([...given, "en", fallbackLocale])];
  }
  const offeredSet: ReadonlySet<string> = new Set(offered);

  const warn = (message: string, details: Record<string, unknown>): void => {
    // Read here, not at load: a page may replace its console later.
    (
      globalThis as {
        console?: { warn: (message: string, details: unknown) => void };
      }
    ).console?.warn(message, details);
  };

  /** The layers a locale's messages are looked up in, most specific first. */
  const layersOf = (locale: string): MessageLayer[] => {
    const out: MessageLayer[] = [];
    for (const tag of new Set([...localeChain(locale, fallbackLocale), "en"])) {
      const layer = layers.get(tag);
      if (layer !== undefined) out.push(layer);
    }
    return out;
  };

  const formatterOf = (locale: string): Translator =>
    createTranslator({ locale, layers: layersOf(locale), warn });

  const texts = new Map<string, LocaleTextHandle>();
  const remembered = new Map<string, LocaleText>();

  /** The offered locale `locale` resolves to. */
  const resolve = (locale: string): string => {
    const tag = canonicalLocale(locale);
    return tag === undefined
      ? fallbackLocale
      : (lookupLocale([tag], offeredSet) ?? fallbackLocale);
  };

  const forLocale = (locale: string): LocaleText => {
    const known = remembered.get(locale);
    if (known !== undefined) return known;
    const resolved = resolve(locale);
    let handle = texts.get(resolved);
    if (handle === undefined) {
      handle = createLocaleText(formatterOf(resolved), english);
      texts.set(resolved, handle);
    }
    if (remembered.size < MAX_REMEMBERED) remembered.set(locale, handle.text);
    return handle.text;
  };

  const negotiate = (
    header: string | null | undefined,
    negotiateOptions: NegotiateOptions = {},
  ): string => {
    const stored = negotiateOptions.stored;
    if (typeof stored === "string" && stored !== "") {
      const tag = canonicalLocale(stored);
      if (tag !== undefined && offeredSet.has(tag)) return tag;
    }
    if (typeof header !== "string" || header === "") return fallbackLocale;
    return (
      lookupLocale(parseAcceptLanguage(header), offeredSet) ?? fallbackLocale
    );
  };

  const i18n: I18n = {
    negotiate,
    forLocale,
    // Static messages hold no timer and load nothing, so there is nothing to stop.
    close: () => {},
  };
  registerInternals(i18n, {
    locales: Object.freeze([...offered]),
    fallbackLocale,
    chainOf: (locale) => [
      ...new Set([...localeChain(locale, fallbackLocale), "en"]),
    ],
    messagesOf: (tag) => ({ ...layers.get(tag) }),
    english,
  });
  return i18n;
}
