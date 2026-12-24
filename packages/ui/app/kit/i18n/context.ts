/**
 * The language a screen reads: the provider's context, the text and
 * formatter hooks over it, `getText` for code outside React, and a mount's
 * controller. `provider.tsx` fills the context. Nothing runs at load.
 */
import type { ReactNode } from "react";
import type { UiFormats } from "../../../lib/kit/browser/i18n/formats.ts";
import type { Translator } from "../../../lib/kit/browser/i18n/translate.ts";
import type {
  MessageArgsParam,
  PlainKeys,
  RichArgs,
  UiTextDirection,
} from "../../../lib/kit/browser/i18n/types.ts";
import type { MessageCatalogue } from "./define";
import { createContext, createElement, Fragment, use, useMemo } from "react";
import { createTranslator } from "../../../lib/kit/browser/i18n/translate.ts";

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

/** What the provider gives the screens below it. */
export interface I18nValue {
  /** The translator of the locale shown. */
  readonly translator: Translator;
  /** The locale shown. */
  readonly locale: string;
  /** Its direction. */
  readonly dir: UiTextDirection;
  /** The locales offered. */
  readonly locales: readonly string[];
  /** Whether a served page's picker shows: the host left `locale` to `"auto"`, more than one locale is offered, and the choice can be stored (never in a mount or an embed, whose host owns the language). */
  readonly canChoose: boolean;
  /** Switches the locale (`"auto"` returns to the order's choice), remembering a served page's reader's choice. */
  readonly setLocale: (locale: string) => void;
}

/** The provider's context; `null` outside one, where text is English. */
export const I18nContext = createContext<I18nValue | null>(null);

/** English, for a screen outside any provider: made on first use. */
let english: Translator | undefined;

/** The translator `getText` reads: the last provider shown's, else English. */
let active: Translator | undefined;

/** Makes `translator` the one `getText` reads; returns what undoes it. */
export function showTranslator(translator: Translator): () => void {
  active = translator;
  return () => {
    if (active === translator) active = undefined;
  };
}

/** The English translator. */
export function englishTranslator(): Translator {
  return (english ??= createTranslator({ locale: "en" }));
}

/** Tells the console once about an unusable translation. */
export function warnOnce(
  message: string,
  details: Record<string, unknown>,
): void {
  // A browser has no logger of the UI's; one line per bad message, ever.
  globalThis.console?.warn(message, details);
}

/** The language below the nearest provider, or `null` outside one. */
export function useI18n(): I18nValue | null {
  return use(I18nContext);
}

/** A catalogue's text, bound to a translator: `t(key, args)` for text, `t.rich(key, args)` for a message with tags. */
export interface Text<M extends Readonly<Record<string, string>>> {
  /** The message at `key`, as text. A message with tags needs {@link Text.rich}. */
  <K extends PlainKeys<M>>(key: K, ...args: MessageArgsParam<M[K]>): string;
  /** The message at `key` as nodes: each tag rendered by the function of its name in `args`. */
  rich: <K extends keyof M & string>(
    key: K,
    args: RichArgs<M[K], ReactNode>,
  ) => ReactNode;
}

/** A `<bdi>` around a value inside a right-to-left sentence. */
function isolateNode(value: string): ReactNode {
  return createElement("bdi", null, value);
}

/** A catalogue's {@link Text} over `translator`. */
function textOf<M extends Readonly<Record<string, string>>>(
  catalogue: MessageCatalogue<M>,
  translator: Translator,
): Text<M> {
  const prefix = `${catalogue.namespace}.`;
  const messages = catalogue.messages as Readonly<Record<string, string>>;
  const plain: PlainText = (key, args) =>
    translator.text(`${prefix}${key}`, messages[key]!, args);
  const rich: Text<M>["rich"] = (key, args) => {
    const values = args as Readonly<Record<string, unknown>>;
    const parts = translator.rich<ReactNode>(
      `${prefix}${key}`,
      messages[key]!,
      values,
      {
        tag: (name, children) => {
          const render = values[name];
          const inner = createElement(Fragment, null, ...children);
          return typeof render === "function"
            ? (render as (node: ReactNode) => ReactNode)(inner)
            : inner;
        },
        isolate: isolateNode,
      },
    );
    return createElement(Fragment, null, ...parts);
  };
  return Object.assign(plain, { rich }) as unknown as Text<M>;
}

/**
 * A catalogue's text in the locale shown: `const t = useText(runnersText);
 * t("killed", { count, runner })`. Stable while the locale is.
 */
export function useText<M extends Readonly<Record<string, string>>>(
  catalogue: MessageCatalogue<M>,
): Text<M> {
  const translator = use(I18nContext)?.translator ?? englishTranslator();
  return useMemo(() => textOf(catalogue, translator), [catalogue, translator]);
}

/** The formatters of the locale shown. */
export function useFormat(): UiFormats {
  return (use(I18nContext)?.translator ?? englishTranslator()).formats;
}

/**
 * A catalogue's text outside React (a toast built in a mutation's
 * callback, a boot's error page): each call reads the locale of the last
 * provider shown, English before any.
 */
export function getText<M extends Readonly<Record<string, string>>>(
  catalogue: MessageCatalogue<M>,
): Text<M> {
  const current = (): Text<M> =>
    textOf(catalogue, active ?? englishTranslator());
  const plain: PlainText = (key, args) =>
    (current() as unknown as PlainText)(key, args);
  const rich: Text<M>["rich"] = (key, args) => current().rich(key, args);
  return Object.assign(plain, { rich }) as unknown as Text<M>;
}

/** A {@link Text} called without its key's types: what `getText` forwards to. */
type PlainText = (
  key: string,
  args?: Readonly<Record<string, unknown>>,
) => string;
