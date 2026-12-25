/**
 * The types of the UIs' language options: what a host passes (`UiMessages`,
 * `UiLocaleOptions`) and what a UI's config carries once they are checked
 * (`UiI18nConfig`). The type-level reading of an ICU message is
 * @bunnery/i18n's, re-exported here under the names the kit uses. Types
 * only: nothing here exists at run time.
 */
import type { I18n, MessagesSource } from "@bunnery/i18n";
import type { TextDirection } from "@bunnery/i18n/lib/core/types";

export type {
  HasTags,
  MessageArgs,
  MessageArgsParam,
  MessageTags,
  PlainKeys,
  RichArgs,
} from "@bunnery/i18n/lib/core/types";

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
   * `messages`, and `locale` when it is a tag; with `i18n`, its locales.
   */
  locales?: readonly string[];
  /**
   * The host's messages, by locale and key, in ICU MessageFormat: one string
   * changed (`{ en: { "kit.locale.label": "Language" } }`) or a whole
   * language. Each locale's is an object, its JSON text, or an async
   * function that loads it (`(lang, { signal, etag }) => …`, answering an
   * object, JSON text or a `fetch` `Response`), called the first time the
   * locale is shown. A key a locale leaves out falls back to `i18n`'s
   * messages, then the built-in translation, then the less specific tag
   * (`pt` for `pt-BR`), then `fallbackLocale`, then English. Default: none.
   */
  messages?: { readonly [locale: string]: MessagesSource<K> };
  /**
   * The app's own languages, made by `createI18n()` (on the server for a
   * served page, in the browser for a mount or an embed): the UI offers its
   * locales and falls back as it does, shows what its sources load for the
   * UI's keys, and machine-translates the UI's missing text with its
   * translator and cache. `locales` and `fallbackLocale` then come from it,
   * and giving either too is refused. Default: none.
   */
  i18n?: I18n;
}

/** A writing direction. */
export type UiTextDirection = TextDirection;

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
