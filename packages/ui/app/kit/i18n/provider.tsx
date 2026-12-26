/**
 * The kit's language provider: which locale a UI shows (in order: the
 * host's fixed `locale`, the reader's stored choice, the host's
 * `localeSource`, then the page's start: the server's reading of
 * `Accept-Language`, or a mount's of `navigator.languages`) and the
 * translations it loads for it, which `useText`, `useFormat` and `getText`
 * read. A switch loads the new language first and keeps the old text
 * meanwhile, then swaps in one render with a short fade (none with reduced
 * motion), setting `lang` and `dir` on the UI's root. A mount's host may
 * also give source functions, called the first time their locale is shown,
 * and its app's `i18n`: its messages for the UI's keys sit under the host's
 * own, the text follows them as they load and arrive, and the keys a locale
 * lacks are machine-translated through it. A served page whose server
 * translates on request (its config's `onDemand`) reports the keys it shows
 * without a text, and swaps their translations in where they stood, with
 * nothing moving; that code is a chunk loaded only then (`wanted.ts`).
 * Nothing runs at load.
 */
import type { ReactNode } from "react";
import type {
  MessageLayer,
  Translator,
} from "../../../lib/kit/browser/i18n/translate.ts";
import type { UiI18nConfig } from "../../../lib/kit/browser/i18n/types.ts";
import type { I18nValue, LocaleController, LocaleLoaders } from "./context";
import type { MountI18nConfig } from "./options";
import type { Wanted } from "./wanted";
import {
  Suspense,
  startTransition,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useReducer,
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
  config?: UiI18nConfig | MountI18nConfig;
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
  /** What a mount's source functions and app `i18n` add to its loads, or `undefined`. */
  extension: LoadExtension | undefined;
  /** A served page's machine translation on request, or `null`. */
  onDemand: NonNullable<UiI18nConfig["onDemand"]> | null;
}

/** The browser's languages, canonical. */
function browserLanguages(): string[] {
  const languages = globalThis.navigator?.languages ?? [];
  return languages.flatMap((each) => canonicalLocale(each) ?? []);
}

/** The settings from a config, or from an embed's props. */
function settingsOf(
  config: UiI18nConfig | MountI18nConfig | undefined,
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
      extension: "extension" in config ? config.extension : undefined,
      onDemand: config.onDemand ?? null,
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
    extension: undefined,
    onDemand: null,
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
  /**
   * For a resource that loads, resolves with the layers: every render waits
   * for it through `use()`, since React may replay a render that suspended once
   * the promise settles, and that replay must call `use()` as the first
   * attempt did. `undefined` when nothing had to load.
   */
  readonly promise: Promise<readonly MessageLayer[]> | undefined;
  /** The layers, once loaded: with an app's `i18n`, with its messages as they are now. */
  readonly assemble: () => readonly MessageLayer[];
  /** What a mount's source functions and app `i18n` added, or `undefined`. */
  readonly begun: ReturnType<LoadExtension["begin"]> | undefined;
}

/** `sources.ts`'s `followed`, bound to the app's `i18n`. */
export type Follow = (
  translator: Translator,
  layers: readonly MessageLayer[],
) => Translator;

/**
 * What a mount's source functions and app `i18n` add to a locale's loads
 * (`extension.ts`, which only the mounts reach).
 */
export interface LoadExtension {
  /** The app's chain for `locale`, or `undefined` for the provider's own. */
  chainOf: (locale: string) => readonly string[] | undefined;
  /**
   * Starts the locale's loads, after the provider's own: fills the `host`
   * layers the options' objects left empty, and adds to `pending`.
   */
  begin: (
    locale: string,
    chain: readonly string[],
    host: (MessageLayer | undefined)[],
    pending: Promise<unknown>[],
  ) => {
    /** The app's messages of a tag, read when the layers are assembled; `undefined` without an app. */
    appLayer: ((tag: string) => MessageLayer | undefined) | undefined;
    /** The translator wrapper, once the loads settled. */
    follow: () => Follow | undefined;
  };
  /** Calls `changed` when the app's messages for `locale` change; returns the unsubscribe. */
  subscribe: (locale: string, changed: () => void) => (() => void) | undefined;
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
  const { extension } = settings;
  const chain =
    extension?.chainOf(locale) ?? localeChain(locale, settings.fallbackLocale);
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
  // A mount's source functions and app (a mount has no `messagesPath`).
  const begun = extension?.begin(locale, chain, host, pending);
  // The app's messages sit under the host's own, over the built-in ones.
  const assemble = (): readonly MessageLayer[] =>
    chain.flatMap((tag, index) =>
      [host[index], begun?.appLayer?.(tag), built[index]].filter(
        (layer): layer is MessageLayer => layer !== undefined,
      ),
    );
  if (pending.length === 0) {
    return { promise: undefined, assemble, begun };
  }
  const resource: Resource = {
    promise: Promise.all(pending).then(() => {
      const value = assemble();
      // Read the way `use()` reads a settled promise, so a later first
      // render (another provider, a remount) does not suspend again.
      const read = resource.promise as Promise<unknown> & {
        status?: string;
        value?: unknown;
      };
      read.status = "fulfilled";
      read.value = value;
      return value;
    }),
    assemble,
    begun,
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

  // The app's text changes as its messages load and translations arrive.
  const { extension } = settings;
  const [version, bump] = useReducer((count: number) => count + 1, 0);
  useEffect(() => extension?.subscribe(locale, bump), [extension, locale]);

  // A served page's machine translation on request, loaded only when its
  // server offers it; its arrivals render again like the app's changes.
  const { onDemand, messagesPath } = settings;
  const [wanted, setWanted] = useState<Wanted | undefined>(undefined);
  useEffect(() => {
    if (onDemand === null || messagesPath === null) return undefined;
    let live = true;
    let made: Wanted | undefined;
    void import("./wanted").then((module) => {
      if (!live) return;
      made = module.createWanted({
        path: messagesPath,
        csrfHeader: onDemand.csrfHeader,
        arrived: bump,
      });
      setWanted(made);
    });
    return () => {
      live = false;
      made?.dispose();
    };
  }, [onDemand, messagesPath]);

  return (
    <Suspense fallback={null}>
      <Translated
        resource={resource}
        version={version}
        wanted={wanted}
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
  /** How many times the app's messages for the locale changed, or translations arrived on request. */
  version: number;
  /** A served page's machine translation on request, once loaded. */
  wanted: Wanted | undefined;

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
  const { resource, version, wanted, locale, locales, canChoose, setLocale } =
    props;
  if (resource.promise !== undefined) use(resource.promise);
  const layers = useMemo(() => {
    void version;
    const assembled = resource.assemble();
    const arrived = wanted?.layer(locale);
    return arrived === undefined ? assembled : [arrived, ...assembled];
  }, [resource, version, wanted, locale]);
  // Set once the loads settled, so the same function at every render.
  const follow = resource.begun?.follow();
  const translator = useMemo(() => {
    const made = createTranslator({ locale, layers, warn: warnOnce });
    const followed = follow === undefined ? made : follow(made, layers);
    return wanted === undefined ? followed : wanted.follow(followed, layers);
  }, [locale, layers, follow, wanted]);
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
