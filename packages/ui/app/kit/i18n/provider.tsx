/**
 * The kit's language provider: which locale a UI shows (in order: the
 * host's fixed `locale`, the reader's stored choice, the host's
 * `localeSource`, then the page's start: the server's reading of
 * `Accept-Language`, or a mount's of `navigator.languages`) and the
 * translations it loads for it, which `useText`, `useFormat` and `getText`
 * read. A switch loads the new language first and keeps the old text
 * meanwhile, then swaps in one render with a short fade (none with reduced
 * motion), setting `lang` and `dir` on the UI's root. Nothing runs at load.
 */
import type { ReactNode } from "react";
import type { MessageLayer } from "../../../lib/kit/browser/i18n/translate.ts";
import type { UiI18nConfig } from "../../../lib/kit/browser/i18n/types.ts";
import type { I18nValue, LocaleController, LocaleLoaders } from "./context";
import {
  Suspense,
  startTransition,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  canonicalLocale,
  localeChain,
  lookupLocale,
} from "../../../lib/kit/browser/i18n/locale.ts";
import { createTranslator } from "../../../lib/kit/browser/i18n/translate.ts";
import { useUiRoot } from "../frame";
import { I18nContext, showTranslator, warnOnce } from "./context";

/** No built-in translations. */
const EMPTY_LOADERS: LocaleLoaders = Object.freeze({});

/** The locales a UI has built in when it lists none: English, which is in the code. */
const ENGLISH_ONLY: readonly string[] = ["en"];

/** Props of {@link I18nProvider}. */
export interface I18nProviderProps {
  /** The UI below it. */
  children?: ReactNode;
  /**
   * The checked language options: a served page's config's `i18n`, or a
   * mount's (`mountI18nConfig`). Default: English and the built-in
   * languages, chosen by the browser's.
   */
  config?: UiI18nConfig;
  /** The UI's built-in translations. Default: none (English only). */
  builtIn?: LocaleLoaders;
  /** Where a served page remembers the reader's choice (`localStorage`). Default: nowhere. */
  storageKey?: string;
  /** The host's locale, read at the start and on `setLocale("auto")` (a mount's `localeSource`). Default: none. */
  localeSource?: () => string | undefined;
  /** A mount's `setLocale()`. Default: none. */
  controller?: LocaleController;
}

/** The checked options a provider works from. */
interface Settings {
  /** `"auto"` or the host's fixed tag. */
  option: string;
  /** Where the order ends: the server's choice, a mount's reading of the browser, or `fallbackLocale`. */
  start: string;
  /** The fallback locale. */
  fallbackLocale: string;
  /** The locales offered. */
  locales: readonly string[];
  /** The host's messages, by locale. */
  messages: UiI18nConfig["messages"];
  /** Where the host's messages of another locale are fetched, or `null`. */
  messagesPath: string | null;
}

/** The browser's languages, canonical. */
function browserLanguages(): string[] {
  const languages = globalThis.navigator?.languages ?? [];
  return languages.flatMap((each) => canonicalLocale(each) ?? []);
}

/** The settings from a config, or from an embed's props. */
function settingsOf(
  config: UiI18nConfig | undefined,
  builtIn: readonly string[],
): Settings {
  if (config !== undefined) {
    return {
      option: config.option,
      start: config.locale,
      fallbackLocale: config.fallbackLocale,
      locales: config.locales,
      messages: config.messages,
      messagesPath: config.messagesPath,
    };
  }
  // A page whose config has no `i18n` (written before it existed): the
  // built-in languages, chosen by the browser's.
  return {
    option: "auto",
    start: lookupLocale(browserLanguages(), new Set(builtIn)) ?? "en",
    fallbackLocale: "en",
    locales: builtIn,
    messages: {},
    messagesPath: null,
  };
}

/** The reader's remembered choice, or `undefined`. Storage can be absent or throw. */
function readChoice(key: string | undefined): string | undefined {
  if (key === undefined) return undefined;
  try {
    return canonicalLocale(globalThis.localStorage?.getItem(key) ?? undefined);
  } catch {
    return undefined;
  }
}

/** Remembers (or, for `undefined`, forgets) the reader's choice; a storage failure only means it is not remembered. */
function storeChoice(
  key: string | undefined,
  locale: string | undefined,
): void {
  if (key === undefined) return;
  try {
    if (locale === undefined) globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, locale);
  } catch {
    // Not remembered; the page still works.
  }
}

/** The locale the order chooses when nothing was asked for explicitly. */
function chooseAuto(
  settings: Settings,
  storageKey: string | undefined,
  localeSource: (() => string | undefined) | undefined,
): string {
  if (settings.option !== "auto") return settings.option;
  const offered = new Set(settings.locales);
  const stored = readChoice(storageKey);
  if (stored !== undefined && offered.has(stored)) return stored;
  const reported = canonicalLocale(localeSource?.());
  if (reported !== undefined) {
    const found = lookupLocale([reported], offered);
    if (found !== undefined) return found;
  }
  return settings.start;
}

/** A locale's translations, loading or loaded. */
interface Resource {
  /** The layers, once loaded. */
  value: readonly MessageLayer[] | undefined;
  /** Resolves with the layers. */
  promise: Promise<readonly MessageLayer[]>;
}

/** Fetches the host's messages of `locale` from a served page's `messagesPath`; `{}` on any failure. */
async function fetchHostMessages(
  path: string,
  locale: string,
): Promise<Readonly<Record<string, string>>> {
  try {
    const response = await globalThis.fetch(
      `${path}/${encodeURIComponent(locale)}.json`,
      { credentials: "same-origin", headers: { accept: "application/json" } },
    );
    if (!response.ok) return {};
    const body: unknown = await response.json();
    return typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}

/** Loads the layers of `locale`: for each tag of its chain, the host's messages, then the built-in translation. */
function loadResource(
  settings: Settings,
  locale: string,
  builtIn: LocaleLoaders,
): Resource {
  const chain = localeChain(locale, settings.fallbackLocale);
  const pending: Promise<unknown>[] = [];
  const host: (MessageLayer | undefined)[] = [];
  const built: (MessageLayer | undefined)[] = [];
  chain.forEach((tag, index) => {
    const given = settings.messages[tag];
    if (given !== undefined) host[index] = given;
    else if (
      settings.messagesPath !== null &&
      settings.locales.includes(tag) &&
      tag !== "en"
    ) {
      pending.push(
        fetchHostMessages(settings.messagesPath, tag).then((found) => {
          host[index] = found;
        }),
      );
    }
    const loader = Object.hasOwn(builtIn, tag) ? builtIn[tag] : undefined;
    if (loader !== undefined) {
      pending.push(
        loader().then(
          (module) => {
            built[index] = module.default;
          },
          (error: unknown) => {
            warnOnce(`@bunnery/ui: the ${tag} translation did not load`, {
              error,
            });
          },
        ),
      );
    }
  });
  const assemble = (): readonly MessageLayer[] =>
    chain.flatMap((_, index) =>
      [host[index], built[index]].filter(
        (layer): layer is MessageLayer => layer !== undefined,
      ),
    );
  if (pending.length === 0) {
    const value = assemble();
    return { value, promise: Promise.resolve(value) };
  }
  const resource: Resource = {
    value: undefined,
    promise: Promise.all(pending).then(() => {
      resource.value = assemble();
      return resource.value;
    }),
  };
  return resource;
}

/** Whether the reader asked for less motion. */
function reducedMotion(): boolean {
  return (
    globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  );
}

/** The short fade a switch of language shows: opacity only, about 200 ms. */
const SWITCH_FADE_MS = 200;

/**
 * Provides a UI's language (see the module's description). Render it above
 * every screen; a screen outside any provider reads English.
 */
export function I18nProvider(props: I18nProviderProps) {
  const builtInLoaders = props.builtIn ?? EMPTY_LOADERS;
  const builtInLocales = useMemo(
    () => [...new Set([...ENGLISH_ONLY, ...Object.keys(builtInLoaders)])],
    [builtInLoaders],
  );
  const { config } = props;
  const settings = useMemo(
    () => settingsOf(config, builtInLocales),
    [config, builtInLocales],
  );
  const { storageKey, localeSource, controller } = props;
  // An explicit request (the picker, `setLocale()`), or `undefined` for the order's choice.
  const [asked, setAsked] = useState<string | undefined>(() => {
    const current = controller?.current;
    return current === undefined || current === "auto" ? undefined : current;
  });
  // A fresh reading of the order (`setLocale("auto")` reads the host again).
  const [round, setRound] = useState(0);

  const locale = useMemo(() => {
    if (asked !== undefined) {
      return lookupLocale([asked], new Set(settings.locales)) ?? asked;
    }
    void round;
    return chooseAuto(settings, storageKey, localeSource);
  }, [asked, round, settings, storageKey, localeSource]);

  const setLocale = useCallback(
    (next: string) => {
      const tag = next === "auto" ? undefined : canonicalLocale(next);
      if (next !== "auto" && tag === undefined) return;
      storeChoice(storageKey, tag);
      startTransition(() => {
        setAsked(tag);
        setRound((value) => value + 1);
      });
    },
    [storageKey],
  );

  useEffect(
    () =>
      controller?.listen(() => {
        const next = controller.current;
        if (next !== undefined) setLocale(next);
      }),
    [controller, setLocale],
  );

  // One cache per settings: a resource, once made, is the same object at every render.
  const cache = useRef(new WeakMap<Settings, Map<string, Resource>>()).current;
  let forSettings = cache.get(settings);
  if (forSettings === undefined) {
    forSettings = new Map();
    cache.set(settings, forSettings);
  }
  let resource = forSettings.get(locale);
  if (resource === undefined) {
    resource = loadResource(settings, locale, builtInLoaders);
    forSettings.set(locale, resource);
  }

  return (
    <Suspense fallback={null}>
      <Translated
        resource={resource}
        locale={locale}
        locales={settings.locales}
        canChoose={
          storageKey !== undefined &&
          settings.option === "auto" &&
          settings.locales.length > 1
        }
        setLocale={setLocale}
      >
        {props.children}
      </Translated>
    </Suspense>
  );
}

/** Props of {@link Translated}. */
interface TranslatedProps {
  /** The locale's translations. */
  resource: Resource;
  /** The locale. */
  locale: string;
  /** The locales offered. */
  locales: readonly string[];
  /** Whether the reader may choose. */
  canChoose: boolean;
  /** Switches the locale. */
  setLocale: (locale: string) => void;
  /** The UI. */
  children?: ReactNode;
}

/** The provider's inner half: waits for the translations (keeping the old text during a switch), then provides them. */
function Translated(props: TranslatedProps) {
  const { resource, locale, locales, canChoose, setLocale } = props;
  const layers = resource.value ?? use(resource.promise);
  const translator = useMemo(
    () => createTranslator({ locale, layers, warn: warnOnce }),
    [locale, layers],
  );
  const root = useUiRoot();
  const shown = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    root.lang = translator.locale;
    root.dir = translator.dir;
    const before = shown.current;
    shown.current = translator.locale;
    if (
      before !== undefined &&
      before !== translator.locale &&
      !reducedMotion() &&
      typeof root.animate === "function"
    ) {
      root.animate([{ opacity: 0.35 }, { opacity: 1 }], {
        duration: SWITCH_FADE_MS,
        easing: "ease-out",
      });
    }
  }, [root, translator]);
  useEffect(() => showTranslator(translator), [translator]);
  const value = useMemo<I18nValue>(
    () => ({
      translator,
      locale: translator.locale,
      dir: translator.dir,
      locales,
      canChoose,
      setLocale,
    }),
    [translator, locales, canChoose, setLocale],
  );
  return <I18nContext value={value}>{props.children}</I18nContext>;
}
