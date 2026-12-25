/**
 * @bunnery/i18n: messages in many languages, for a Bun server and a
 * browser alike. This entry is browser-safe and has no dependency; nothing
 * runs when it is imported.
 */
export type { EnglishEntry, MessageCatalogue } from "./core/define";
export type { I18n, I18nOptions, MessagesSource, SourceHelpers } from "./i18n";
export type { I18nStore, MachineTranslator, TranslateRequest } from "./machine";
export type { EnglishStream } from "./stream";
export type { LocaleText } from "./text";
export { checkMessages } from "./catalogues";
export { defineMessages } from "./core/define";
export {
  canonicalLocale,
  localeDirection,
  parseAcceptLanguage,
} from "./core/locale";
export { createI18n } from "./i18n";
