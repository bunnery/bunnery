/**
 * Locales: canonical tags, the `Accept-Language` header, RFC 4647 lookup,
 * the chain a message is looked up along, and the writing direction:
 * @bunnery/i18n's, re-exported where the kit imports them.
 */
export {
  MAX_ACCEPT_LANGUAGE_LENGTH,
  MAX_ACCEPT_LANGUAGE_TAGS,
  canonicalLocale,
  localeChain,
  localeDirection,
  lookupLocale,
  parseAcceptLanguage,
  truncations,
} from "@bunnery/i18n/lib/core/locale";
