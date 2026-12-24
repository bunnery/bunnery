/**
 * A mount's language options, checked and resolved into the config a
 * provider takes: the shape refused at once with a `TypeError` (a message's
 * arguments are checked when it is first shown), the offered locales, and
 * the start the browser's languages give. Only mounts (and embeds) import
 * it; a served page's config is checked by its server. Nothing runs at load.
 */
import type { LocaleLoaders } from "./context";
import type {
  UiI18nConfig,
  UiLocaleOptions,
} from "../../../lib/kit/browser/i18n/types.ts";
import {
  offeredLocales,
  resolveMountLocale,
} from "../../../lib/kit/browser/i18n/check.ts";
import {
  canonicalLocale,
  localeDirection,
  lookupLocale,
} from "../../../lib/kit/browser/i18n/locale.ts";
import { PSEUDO_LOCALES } from "../../../lib/kit/browser/i18n/pseudo.ts";

/**
 * The provider's config for a mount's (or an embed's) language `options`,
 * over the UI's built-in translations.
 *
 * @throws A `TypeError` naming `fn` for an option of the wrong shape.
 */
export function mountI18nConfig(
  options: UiLocaleOptions,
  builtIn: LocaleLoaders | undefined,
  fn: string,
): UiI18nConfig {
  const resolved = resolveMountLocale(options, fn);
  const locales = offeredLocales(
    resolved.locales,
    // The pseudo-locales are offered only when `locales` names them.
    [
      "en",
      ...Object.keys(builtIn ?? {}).filter(
        (tag) => !PSEUDO_LOCALES.includes(tag),
      ),
    ],
    resolved.messages,
    resolved.locale,
  );
  const browser = (globalThis.navigator?.languages ?? []).flatMap(
    (each) => canonicalLocale(each) ?? [],
  );
  const locale =
    resolved.locale === "auto"
      ? (lookupLocale(browser, new Set(locales)) ?? resolved.fallbackLocale)
      : resolved.locale;
  return {
    option: resolved.locale,
    locale,
    dir: localeDirection(locale),
    fallbackLocale: resolved.fallbackLocale,
    locales,
    messages: resolved.messages,
    messagesPath: null,
  };
}
