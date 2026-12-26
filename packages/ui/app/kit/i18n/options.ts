/**
 * A mount's language options, checked and resolved into the config a
 * provider takes: the shape refused at once with a `TypeError` (a message's
 * arguments are checked when it is first shown), the offered locales, and
 * the start the browser's languages give. Only mounts (and embeds) import
 * it; a served page's config is checked by its server. Nothing runs at load.
 */
import type { EnglishLoader, LocaleLoaders } from "./context";
import type { LoadExtension } from "./provider";
import type {
  MountLocale,
  MountSourceFunction,
} from "../../../lib/kit/browser/i18n/check.ts";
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
import { loadExtension } from "./extension";

/** Where a mount's messages come from besides its options' objects. */
export interface MountLanguageSource {
  /** The host's source functions, by canonical locale. */
  readonly sources: Readonly<Record<string, MountSourceFunction>>;
  /** The app's `i18n`, when given. */
  readonly i18n: MountLocale["i18n"];
  /** When the app's translator is asked for the UI's keys a locale lacks. */
  readonly machineTranslation: MountLocale["machineTranslation"];
  /** The UI's whole English, for `"ahead"`; without it, `"ahead"` asks as `"on-demand"` does. */
  readonly english: EnglishLoader | undefined;
  /** The locales the UI has built in: one a locale's tags reach has every key, and is not asked for. */
  readonly builtIn: readonly string[];
}

/** A mount's (or an embed's) checked language options: the config, and what its {@link MountLanguageSource} adds to the loads. */
export interface MountI18nConfig extends UiI18nConfig {
  /** The loads of the source functions and the app's `i18n`; `undefined` with neither. */
  readonly extension: LoadExtension | undefined;
}

/**
 * The provider's config for a mount's (or an embed's) language `options`,
 * over the UI's built-in translations; `english` is the UI's whole English,
 * for `machineTranslation: "ahead"`.
 *
 * @throws A `TypeError` naming `fn` for an option of the wrong shape.
 */
export function mountI18nConfig(
  options: UiLocaleOptions,
  builtIn: LocaleLoaders | undefined,
  fn: string,
  english?: EnglishLoader,
): MountI18nConfig {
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
    {
      ...resolved.messages,
      ...Object.fromEntries(
        Object.keys(resolved.sources).map((tag) => [tag, {}]),
      ),
    },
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
    extension:
      resolved.i18n === undefined && Object.keys(resolved.sources).length === 0
        ? undefined
        : loadExtension({
            sources: resolved.sources,
            i18n: resolved.i18n,
            machineTranslation: resolved.machineTranslation,
            english,
            builtIn: Object.keys(builtIn ?? {}),
          }),
  };
}
