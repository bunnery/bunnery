/**
 * What the package's other entries read of an instance (`./http` serves a
 * locale's messages; `./react` follows its changes), kept off its public
 * shape. Nothing runs at load beyond making the registry.
 */

import type { Translator } from "./core/formatter";

/** An instance's internals. */
export interface I18nInternals {
  /** The locales offered, canonical, in order (English and the fallback included). */
  readonly locales: readonly string[];
  /** The fallback locale, canonical. */
  readonly fallbackLocale: string;
  /** The tags a locale's messages are looked up along, most specific first. */
  readonly chainOf: (locale: string) => string[];
  /** One tag's own messages now: what code gives, then what a source loaded, then machine translations. */
  readonly messagesOf: (tag: string) => Record<string, string>;
  /** Each catalogue key's English. */
  readonly english: ReadonlyMap<string, string>;
  /** Starts the loads `locale` needs (as a first use does) and resolves when the source functions of its tags have answered or failed. */
  readonly loaded: (locale: string) => Promise<void>;
  /**
   * The formatter of the offered locale `locale` resolves to, as
   * `forLocale()` would give it (its loads started): stable, it formats with
   * what the locale has at each call and asks for missing keys' translations.
   */
  readonly translatorOf: (locale: string) => Translator;
}

/** The registry, by instance. */
const REGISTRY = /* @__PURE__ */ new WeakMap<object, I18nInternals>();

/** Records `internals` for `i18n`. */
export function registerInternals(
  i18n: object,
  internals: I18nInternals,
): void {
  REGISTRY.set(i18n, internals);
}

/** The internals of an instance `createI18n()` made, or `undefined` for anything else. */
export function internalsOf(i18n: unknown): I18nInternals | undefined {
  return typeof i18n === "object" && i18n !== null
    ? REGISTRY.get(i18n)
    : undefined;
}
