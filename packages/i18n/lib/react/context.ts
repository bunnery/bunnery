/**
 * The language a React tree reads: the provider's context, the text and
 * formatter hooks over it, and `getText` for code outside React. A provider
 * fills the context: `./react`'s `I18nProvider` over an instance, or
 * @bunnery/ui's over a UI's own options. Nothing runs at load.
 */
import type { ReactNode } from "react";
import type { MessageCatalogue } from "../core/define";
import type { Formats } from "../core/formats";
import type { RichRenderer, Translator } from "../core/formatter";
import type {
  MessageArgsParam,
  PlainKeys,
  RichArgs,
  TextDirection,
} from "../core/types";
import { createContext, createElement, Fragment, use, useMemo } from "react";
import { createTranslator } from "../core/formatter";

/** What a provider gives the components below it. */
export interface I18nValue {
  /** The formatter of the locale shown. */
  readonly translator: Translator;
  /** The locale shown. */
  readonly locale: string;
  /** Its direction. */
  readonly dir: TextDirection;
  /** The locales offered. */
  readonly locales: readonly string[];
  /** Whether a language picker should show: more than one locale is offered and the reader may choose. */
  readonly canChoose: boolean;
  /** Switches the locale (`"auto"` returns to the provider's own choice), remembering the reader's choice where the provider stores one. */
  readonly setLocale: (locale: string) => void;
}

/** The provider's context; `null` outside one, where text is English. */
export const I18nContext = /* @__PURE__ */ createContext<I18nValue | null>(
  null,
);

/** English, for a component outside any provider: made on first use. */
let english: Translator | undefined;

/** The formatter `getText` reads: the last provider shown's, else English. */
let active: Translator | undefined;

/** Makes `translator` the one `getText` reads; returns what undoes it. */
export function showTranslator(translator: Translator): () => void {
  active = translator;
  return () => {
    if (active === translator) active = undefined;
  };
}

/** The English formatter. */
export function englishTranslator(): Translator {
  return (english ??= createTranslator({ locale: "en" }));
}

/** The language below the nearest provider, or `null` outside one. */
export function useI18n(): I18nValue | null {
  return use(I18nContext);
}

/** A catalogue's text, bound to a formatter: `t(key, args)` for text, `t.rich(key, args)` for a message with tags. */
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

/**
 * Whether a rich call's argument is a tag's renderer: a function, given
 * the tag's content as one node. Its signature cannot be checked at run
 * time; the call's types ask for it.
 */
function isNodeRenderer(
  value: unknown,
): value is (node: ReactNode) => ReactNode {
  return typeof value === "function";
}

/** A catalogue's {@link Text} over `translator`. */
function textOf<M extends Readonly<Record<string, string>>>(
  catalogue: MessageCatalogue<M>,
  translator: Translator,
): Text<M> {
  const prefix = `${catalogue.namespace}.`;
  const messages: Readonly<Record<string, string>> = catalogue.messages;
  function plain<K extends PlainKeys<M>>(
    key: K,
    ...args: MessageArgsParam<M[K]>
  ): string;
  function plain<TValue>(
    key: string,
    args?: Readonly<Record<string, TValue>>,
  ): string {
    return translator.text(`${prefix}${key}`, messages[key]!, args);
  }
  /** A rich call over its arguments as a record: each tag's renderer is read by its name. */
  function richOf<TValue>(
    key: string,
    args: Readonly<Record<string, TValue>>,
  ): ReactNode {
    const render: RichRenderer<ReactNode> = {
      tag: (name, children) => {
        const renderer = args[name];
        const inner = createElement(Fragment, null, ...children);
        return isNodeRenderer(renderer) ? renderer(inner) : inner;
      },
      isolate: isolateNode,
    };
    const parts = translator.rich(
      `${prefix}${key}`,
      messages[key]!,
      args,
      render,
    );
    return createElement(Fragment, null, ...parts);
  }
  const rich: Text<M>["rich"] = (key, args) => richOf(key, args);
  const text: Text<M> = Object.assign(plain, { rich });
  return text;
}

/**
 * A catalogue's text in the locale shown: `const t = useText(CHECKOUT);
 * t("items", { count })`, and `t.rich("terms", { link: (children) => <a>{children}</a> })`
 * for a message with tags. English outside a provider.
 */
export function useText<M extends Readonly<Record<string, string>>>(
  catalogue: MessageCatalogue<M>,
): Text<M> {
  const value = use(I18nContext);
  const translator = value?.translator ?? englishTranslator();
  // The value changes when the locale's text does, so the text is made again.
  return useMemo(
    () => textOf(catalogue, translator),
    [catalogue, translator, value],
  );
}

/** The formatters of the locale shown: numbers, sizes, dates, relative times, lists and units. */
export function useFormat(): Formats {
  return (use(I18nContext)?.translator ?? englishTranslator()).formats;
}

/** The language of the nearest provider, for a language picker: English, alone, outside one. */
export interface LocaleState {
  /** The locale shown, canonical. */
  readonly locale: string;
  /** Its writing direction. */
  readonly dir: TextDirection;
  /** The locales offered. */
  readonly locales: readonly string[];
  /** Switches the locale: a tag, or `"auto"` for the provider's own choice. Does nothing outside a provider. */
  readonly setLocale: (locale: string) => void;
}

/** English alone, outside any provider. */
const OUTSIDE: LocaleState = Object.freeze({
  locale: "en",
  dir: "ltr",
  locales: Object.freeze(["en"]),
  setLocale: () => {},
});

/** The locale shown, its direction, the locales offered and the way to switch: for a language picker. */
export function useLocale(): LocaleState {
  const value = use(I18nContext);
  return useMemo(
    () =>
      value === null
        ? OUTSIDE
        : {
            locale: value.locale,
            dir: value.dir,
            locales: value.locales,
            setLocale: value.setLocale,
          },
    [value],
  );
}

/**
 * A catalogue's text outside React (a message built in a callback): each
 * call reads the locale of the last provider shown, English before any.
 */
export function getText<M extends Readonly<Record<string, string>>>(
  catalogue: MessageCatalogue<M>,
): Text<M> {
  const current = (): Text<M> =>
    textOf(catalogue, active ?? englishTranslator());
  function plain<K extends PlainKeys<M>>(
    key: K,
    ...args: MessageArgsParam<M[K]>
  ): string {
    return current()(key, ...args);
  }
  const rich: Text<M>["rich"] = (key, args) => current().rich(key, args);
  const text: Text<M> = Object.assign(plain, { rich });
  return text;
}
