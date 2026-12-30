/**
 * The language a screen reads: @bunnery/i18n's React context, its text and
 * formatter hooks and `getText` for code outside React, re-exported where
 * the UIs import them, beside a mount's controller. `provider.tsx` fills
 * the context. Nothing runs at load.
 */

export type { I18nValue, Text } from "@bunnery/i18n/lib/react/context";
export {
  englishTranslator,
  getText,
  I18nContext,
  showTranslator,
  useFormat,
  useI18n,
  useText,
} from "@bunnery/i18n/lib/react/context";

/**
 * A UI's whole English by key (its `english.gen.json`), a chunk of its own:
 * what a mount with `machineTranslation: "ahead"` asks to have translated.
 */
export type EnglishLoader = () => Promise<{
  readonly default: Readonly<Record<string, string>>;
}>;

/** A UI's built-in translations: a loader per locale, each a chunk of its own. */
export type LocaleLoaders = Readonly<
  Record<
    string,
    () => Promise<{ readonly default: Readonly<Record<string, string>> }>
  >
>;

/**
 * A mount's hold on its provider: `setLocale()` from outside React. The
 * provider follows {@link LocaleController.current} and every
 * {@link LocaleController.set}.
 */
export interface LocaleController {
  /** The last locale asked for, `"auto"` or a tag; `undefined` before any. */
  readonly current: string | undefined;
  /** Asks for a locale: `"auto"` or a tag. */
  set: (locale: string) => void;
  /** Calls `onChange` after each {@link set}; returns the unsubscribe. */
  listen: (onChange: () => void) => () => void;
}

/** A new {@link LocaleController}. */
export function createLocaleController(): LocaleController {
  const listeners = new Set<() => void>();
  let current: string | undefined;
  return {
    get current() {
      return current;
    },
    set: (locale) => {
      current = locale;
      for (const listener of [...listeners]) listener();
    },
    listen: (onChange) => {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
  };
}

/** Tells the console once about an unusable translation. */
export function warnOnce<TDetails extends object>(
  message: string,
  details: TDetails,
): void {
  // A browser has no logger of the UI's; one line per bad message, ever.
  globalThis.console?.warn(message, details);
}

/**
 * The messages of a loaded table: its members that are strings, by key.
 * Anything but an object of them (an array, a primitive, `null`) is `{}`.
 */
export function readMessageTable<TValue>(
  value: TValue,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return out;
  }
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;
    const member = value[key];
    if (typeof member === "string") out[key] = member;
  }
  return out;
}
