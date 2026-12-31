/**
 * `I18nProvider`: an instance's text for a React tree. Nothing runs at load.
 */
import type { ReactNode } from "react";
import type { I18n } from "../i18n";
import type { I18nValue } from "./context";
import {
  createElement,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { canonicalLocale } from "../core/locale";
import { internalsOf } from "../internals";
import { I18nContext, showTranslator } from "./context";

/** An element the provider sets `lang` and `dir` on. */
export interface LanguageRoot {
  /** Sets an attribute, as an `Element` does. */
  setAttribute: (name: string, value: string) => void;
}

/** Props of {@link I18nProvider}. */
export interface I18nProviderProps {
  /** The instance whose text the tree shows. */
  i18n: I18n;
  /**
   * The locale to show: the app's choice (the server's reading of the
   * request, a user's setting). Default: the first offered one the
   * browser's languages ask for. A reader's stored choice wins over both.
   */
  locale?: string;
  /** Where the reader's choice from `setLocale()` is remembered (a `localStorage` key). Default: nowhere. */
  storageKey?: string;
  /** An element given the locale's `lang` and `dir`, such as `document.documentElement`. Default: none. */
  root?: LanguageRoot;
  /** The tree. */
  children?: ReactNode;
}

/** What the reader's choice is kept in: the page's `localStorage`. */
interface ChoiceStorage {
  /** The value at `key`, or `null`. */
  getItem: (key: string) => string | null;
  /** Keeps `value` at `key`. */
  setItem: (key: string, value: string) => void;
  /** Forgets `key`. */
  removeItem: (key: string) => void;
}

/**
 * Whether `value` is a storage: an object with the three functions. Their
 * signatures cannot be checked at run time; the Web Storage API's are
 * these.
 */
function isChoiceStorage(value: unknown): value is ChoiceStorage {
  return (
    typeof value === "object" &&
    value !== null &&
    "getItem" in value &&
    typeof value.getItem === "function" &&
    "setItem" in value &&
    typeof value.setItem === "function" &&
    "removeItem" in value &&
    typeof value.removeItem === "function"
  );
}

/** `value` when it is a storage, else `undefined`. */
function readStorage(value: unknown): ChoiceStorage | undefined {
  return isChoiceStorage(value) ? value : undefined;
}

/** The storage the reader's choice is kept in, when the page has one. */
function storage(): ChoiceStorage | undefined {
  try {
    return readStorage(Reflect.get(globalThis, "localStorage"));
  } catch {
    // A page whose storage is refused (a sandboxed frame).
    return undefined;
  }
}

/** The browser's languages (`navigator.languages`), the strings among them: none outside a browser. */
function readLanguages(navigator: unknown): string[] {
  if (
    typeof navigator !== "object" ||
    navigator === null ||
    !("languages" in navigator) ||
    !Array.isArray(navigator.languages)
  ) {
    return [];
  }
  return navigator.languages.filter(
    (each): each is string => typeof each === "string",
  );
}

/** The browser's languages, as an `Accept-Language` header would list them. */
function browserLanguages(): string {
  return readLanguages(Reflect.get(globalThis, "navigator")).join(",");
}

/**
 * Gives the tree below it `i18n`'s text in one locale, which
 * `useText(catalogue)`, `useFormat()` and `useLocale()` read. The locale is
 * the reader's stored choice (with `storageKey`) when it is offered, else
 * `locale`, else the first offered one the browser's languages ask for. The
 * tree re-renders when the locale's text changes: a source loaded, a
 * machine translation arrived. A switch with `setLocale()` renders in a
 * transition, keeping the old text until the new is ready.
 *
 * ```tsx
 * <I18nProvider i18n={i18n} locale={serverLocale} storageKey="lang" root={document.documentElement}>
 *   <App />
 * </I18nProvider>
 * ```
 *
 * @throws A `TypeError` for an `i18n` that `createI18n()` did not make.
 */
export function I18nProvider(props: I18nProviderProps): ReactNode {
  const { i18n, storageKey } = props;
  const internals = internalsOf(i18n);
  if (internals === undefined) {
    throw new TypeError(
      "I18nProvider: i18n must be an instance createI18n() made",
    );
  }
  const offered = internals.locales;

  const [picked, setPicked] = useState<string | undefined>(() => {
    if (storageKey === undefined) return undefined;
    const stored = canonicalLocale(storage()?.getItem(storageKey) ?? "");
    return stored !== undefined && offered.includes(stored)
      ? stored
      : undefined;
  });
  const wanted =
    picked ??
    (props.locale === undefined
      ? i18n.negotiate(browserLanguages())
      : props.locale);
  const locale = i18n.forLocale(wanted).locale;

  // Re-rendered when the locale's text changes underneath it.
  const [version, setVersion] = useState(0);
  useEffect(
    () =>
      i18n.subscribe((changed) => {
        if (changed === locale) setVersion((n) => n + 1);
      }),
    [i18n, locale],
  );

  const setLocale = useCallback(
    (next: string) => {
      const store = storageKey === undefined ? undefined : storage();
      if (next === "auto") {
        if (storageKey !== undefined) store?.removeItem(storageKey);
        startTransition(() => setPicked(undefined));
        return;
      }
      const tag = canonicalLocale(next);
      if (tag === undefined || !offered.includes(tag)) return;
      if (storageKey !== undefined) store?.setItem(storageKey, tag);
      startTransition(() => setPicked(tag));
    },
    [offered, storageKey],
  );

  // `version` is a dependency so that a change of text makes a new value.
  const value = useMemo<I18nValue>(() => {
    void version;
    const translator = internals.translatorOf(locale);
    return {
      translator,
      locale,
      dir: translator.dir,
      locales: offered,
      canChoose: offered.length > 1,
      setLocale,
    };
  }, [internals, locale, offered, setLocale, version]);

  const root = props.root;
  useLayoutEffect(() => {
    root?.setAttribute("lang", value.locale);
    root?.setAttribute("dir", value.dir);
  }, [root, value.locale, value.dir]);

  useEffect(() => showTranslator(value.translator), [value.translator]);

  return createElement(I18nContext, { value }, props.children);
}
