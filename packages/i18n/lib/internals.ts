/**
 * What the package's other entries read of an instance (`./http` serves a
 * locale's messages; `./react` follows its changes; @bunnery/ui's UIs show
 * their text from it), kept off its public shape. Nothing runs at load.
 */

import type { MessageTable } from "./core/check";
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
  /**
   * Makes the keys of a package's own text (a UI's) known to the instance:
   * with `english`, their English, so they are checked like a catalogue's,
   * offered to a source's `english()` and machine-translated; with `table`
   * alone (the browser, which has no English to spare), their arguments and
   * tags. What a source loaded for them before, and left out, is kept now.
   * A key the instance already knows keeps its English.
   */
  readonly adopt: (keys: {
    readonly english?: ReadonlyMap<string, string>;
    readonly table?: MessageTable;
  }) => void;
  /**
   * Asks for the machine translation of `key` (whose English is
   * `englishText`) in the offered locale `locale` resolves to, once, when
   * the locale's own messages lack it: nothing without a translator, for
   * English, or while a first load of the locale runs. Returns the promise
   * of that one request, settled once the translation arrived or failed
   * (the same promise to every caller while it is on its way), or
   * `undefined` when nothing was asked.
   */
  readonly ask: (
    locale: string,
    key: string,
    englishText: string,
  ) => Promise<void> | undefined;
  /** Whether the instance has a translator (`translate`). */
  readonly translates: boolean;
  /** How long one call to the translator may take, in milliseconds (`limits.timeoutMs`). */
  readonly translateTimeoutMs: number;
}

/**
 * Where an instance keeps its internals: a property under a registered
 * symbol, so a copy of this package bundled elsewhere (a prebuilt mount's)
 * reads an instance the app's copy made. The version is in the name: a
 * change to {@link I18nInternals} that an older copy cannot read is a new
 * name.
 */
const INTERNALS: unique symbol = /* @__PURE__ */ Symbol.for(
  "@bunnery/i18n.internals.v1",
);

/** Records `internals` for `i18n`, as a property nothing enumerates. */
export function registerInternals(
  i18n: object,
  internals: I18nInternals,
): void {
  Object.defineProperty(i18n, INTERNALS, { value: internals });
}

/** The internals of an instance `createI18n()` made (by any copy of this package), or `undefined` for anything else. */
export function internalsOf<TValue>(i18n: TValue): I18nInternals | undefined {
  if (typeof i18n !== "object" || i18n === null || !(INTERNALS in i18n)) {
    return undefined;
  }
  const internals = i18n[INTERNALS];
  return isInternals(internals) ? internals : undefined;
}

/**
 * Whether `value` is what {@link registerInternals} recorded: an object
 * under this package's registered symbol, which only an instance of it
 * holds. Its members are trusted, not checked: the symbol's versioned name
 * is what keeps two incompatible copies apart.
 */
function isInternals(value: unknown): value is I18nInternals {
  return typeof value === "object" && value !== null;
}
