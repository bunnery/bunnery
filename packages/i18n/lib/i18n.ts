/**
 * `createI18n()`: the one object an app makes for its languages. It holds
 * the catalogues (the English and its keys), the locales offered and each
 * locale's messages (an object, JSON text, or a function that loads them);
 * it negotiates a request's locale, and gives one {@link LocaleText} per
 * locale, made once and reused by every request. With a `translate`, a key
 * a locale lacks shows its fallback at once and is machine-translated
 * behind it, under limits, checked, and cached. Browser-safe: nothing runs
 * at load.
 */
import type {
  MessageLayer,
  Translator,
  TranslatorOptions,
} from "./core/formatter";
import type { EnglishEntry } from "./core/define";
import type { AnyCatalogue, CatalogueKeys, ReadCatalogues } from "./catalogues";
import type { I18nLimits } from "./limits";
import type {
  I18nStore,
  Machine,
  MachineProvenance,
  MachineTranslator,
} from "./machine";
import type { EnglishStream } from "./stream";
import type { LocaleText, LocaleTextHandle, UseHook } from "./text";
import type { MessageTable } from "./core/check";
import { isRecord, messagesProblems } from "./core/check";
import { createTranslator, parsed } from "./core/formatter";
import {
  canonicalLocale,
  localeChain,
  lookupLocale,
  parseAcceptLanguage,
  truncations,
} from "./core/locale";
import { readCatalogues, readMessages } from "./catalogues";
import { readError, readErrorMessage } from "./core/read";
import { registerInternals } from "./internals";
import { createLimiter, resolveLimits } from "./limits";
import { arrivalProblem, createMachine, isTranslator } from "./machine";
import { createLocaleText } from "./text";
import { unrefTimer } from "./timers";

/** A locale's messages by full key. */
type Messages<K extends string> = { readonly [P in K]?: string };

/**
 * What a source function gets: the English, a way to machine-translate it,
 * a signal, and the ETag of its last load.
 */
export interface SourceHelpers<K extends string = string> {
  /** The English of every catalogue, one entry at a time. */
  readonly english: () => AsyncIterable<EnglishEntry>;
  /**
   * Translates a stream of English (`english()`, or NDJSON bytes such as
   * `Bun.file("en.ndjson").stream()`) into `lang` with the instance's
   * `translate`, in batches and under its `limits`; what the cache already
   * has is not asked for again. Keys `messages` already gives in code are
   * skipped. Resolves with the translations that passed the checks.
   */
  readonly translate: (
    english: EnglishStream,
    lang: string,
  ) => Promise<Messages<K>>;
  /** Aborted when the instance closes or the load passes `cache.timeoutMs`. */
  readonly signal: AbortSignal;
  /** The ETag the last load answered, for a conditional request (`If-None-Match`). */
  readonly etag?: string;
}

/**
 * What `messages[locale]` holds: the locale's messages by full key, as an
 * object or as its JSON text; or a function that loads them, called the
 * first time the locale is needed and again when its copy is stale. The
 * function may answer an object, JSON text, a `fetch` `Response` (its ETag
 * kept, a `304` keeping the copy), or `{ notModified: true }` to keep the
 * copy it has, directly (a `bun:sqlite` query, `readFileSync`) or as a
 * promise.
 */
export type MessagesSource<K extends string = string> =
  Messages<K> | string | SourceLoader<K>;

/** A {@link MessagesSource} that is a function: it loads a locale's messages. */
type SourceLoader<K extends string> = (
  lang: string,
  helpers: SourceHelpers<K>,
) => SourceResult<K> | Promise<SourceResult<K>>;

/** What a source function answers: messages, their JSON text, a `Response`, or "not modified". */
type SourceResult<K extends string> =
  Messages<K> | string | Response | { readonly notModified: true };

/** Whether a locale's source is a function that loads its messages. */
function isLoader<K extends string>(
  source: MessagesSource<K>,
): source is SourceLoader<K> {
  return typeof source === "function";
}

/**
 * The options of {@link createI18n}. Every field is optional. `TGet` and
 * `TSet` are what `cache.store`'s `get` and `set` resolve with, taken from
 * the store given (see {@link I18nStore}).
 */
export interface I18nOptions<
  C extends readonly AnyCatalogue[] = readonly AnyCatalogue[],
  /* eslint-disable no-restricted-syntax -- the defaults of a bare `I18nOptions`: any store's results, as `I18nStore`'s defaults; `createI18n()` takes them from the store it is given */
  TGet = unknown,
  TSet = unknown,
  /* eslint-enable no-restricted-syntax */
> {
  /**
   * The app's catalogues, each made by `defineMessages()`: they make the
   * keys known, so `messages` is typed and checked against their English.
   * Default: none, which checks `messages` for shape and ICU only.
   */
  catalogues?: C;
  /**
   * The locales offered, as BCP 47 tags: what `negotiate()` chooses among.
   * English (`"en"`) and `fallbackLocale` are always offered. Default:
   * English, `fallbackLocale` and each locale of `messages`.
   */
  locales?: readonly string[];
  /**
   * The locale a message missing in the reader's locale (and its less
   * specific tags) is looked up in next, before the catalogues' English, and
   * the one `negotiate()` answers when nothing offered matches. Default:
   * `"en"`.
   */
  fallbackLocale?: string;
  /**
   * Each locale's messages by full key, in ICU MessageFormat: an object, its
   * JSON text, or a function that loads them (see {@link MessagesSource}).
   * An object or JSON is checked against its English when the instance is
   * made; what a function loads is checked when it arrives, and a message
   * that fails is left out, with one warning. Default: none.
   */
  messages?: { readonly [locale: string]: MessagesSource<CatalogueKeys<C>> };
  /**
   * Machine translation for the keys a locale lacks: a function from one
   * message (`{ lang, message, enValue, note, signal }`) to its translation,
   * or an adapter. Each translation is checked against its English before it
   * is used or cached. Default: none, so a missing key shows its fallback.
   */
  translate?: MachineTranslator;
  /** Caching of loaded messages and machine translations. Every field is optional. */
  cache?: {
    /** How long a source function's messages stay fresh, in milliseconds; a stale copy is served while one reload runs. Default: 600,000 (10 minutes). */
    ttl?: number;
    /** How long a machine translation is kept, in milliseconds. Default: 2,592,000,000 (30 days). */
    machineTtl?: number;
    /** Reloads every source function's locale this often, in milliseconds. Default: none. */
    refreshInterval?: number;
    /** How long one load of a source function may take, and how long `ready()` waits by default, in milliseconds. Default: 10,000. */
    timeoutMs?: number;
    /** Where loaded messages and machine translations persist and are shared between instances: anything with `get(key)` and `set(key, value, { ttl })`, such as a `@bunnery/cache` cache. Default: memory only. */
    store?: I18nStore<TGet, TSet>;
  };
  /** Limits on the calls made to `translate`. Every field is optional. */
  limits?: I18nLimits;
}

/** How {@link I18n.negotiate} chooses. */
export interface NegotiateOptions {
  /** A choice the reader made and the app stored (a cookie): it wins when it is offered. Default: none. */
  stored?: string | null;
}

/** An app's languages, made by {@link createI18n}. */
export interface I18n {
  /**
   * The locale to answer in: `options.stored` when it is offered, else the
   * first offered one an `Accept-Language` header asks for (RFC 4647
   * lookup), else the fallback locale.
   */
  negotiate: (
    header: string | null | undefined,
    options?: NegotiateOptions,
  ) => string;
  /**
   * The text of `locale` (an offered one, or the closest offered; the
   * fallback locale for one that is not offered): one object per locale,
   * made on first use and reused, never one per request. Its text changes
   * underneath it as messages load and translations arrive.
   */
  forLocale: (locale: string) => LocaleText;
  /**
   * Resolves when `locale`'s messages have loaded and every key of
   * `options.catalogues` (default: all of them) has a translation or has
   * failed to get one: for text sent once, such as an e-mail. It never
   * rejects on a translator's failure (the text falls back), only when
   * `options.timeoutMs` (default: `cache.timeoutMs`) passes.
   */
  ready: (
    locale: string,
    options?: { catalogues?: readonly AnyCatalogue[]; timeoutMs?: number },
  ) => Promise<void>;
  /** Reloads the source functions of `locale` (and its less specific tags and fallback), or of every locale, now. */
  refresh: (locale?: string) => Promise<void>;
  /** Calls `listener` with a locale each time its text changes (messages loaded, translations arrived); returns the function that stops it. */
  subscribe: (listener: (locale: string) => void) => () => void;
  /** Where `key`'s text in `locale` came from, when it is a machine translation: its translator and when; `undefined` otherwise. */
  provenance: (locale: string, key: string) => MachineProvenance | undefined;
  /** Stops the instance: its timers, the loads and translations in flight; what has loaded stays usable. */
  close: () => void;
}

/** A {@link UseHook} that returns the promise of the request it made, or of the one already on its way. */
type AskHook = (key: string, english: string) => Promise<void> | undefined;

/** The most distinct strings {@link I18n.forLocale} remembers the answer for. */
const MAX_REMEMBERED = 256;

/** Who the errors and warnings are from. */
const FN = "createI18n";

/** A source function, as the instance calls it: what it answers is read before it is used. */
type SourceFunction = SourceLoader<string>;

/** What a load of a source function answered, read. */
type SourceAnswer =
  | {
      /** The copy kept is still current. */
      readonly notModified: true;
    }
  | {
      /** New messages. */
      readonly notModified: false;
      /** The messages, by full key: each checked before it is used. */
      readonly messages: object;
      /** The response's ETag. */
      readonly etag: string | undefined;
    };

/** A "not modified" answer. */
const NOT_MODIFIED: SourceAnswer = { notModified: true };

/**
 * The messages a source answered (an object, or its JSON parsed): checked
 * for being an object.
 *
 * @throws An `Error` for anything else.
 */
function readSourceMessages(
  messages: unknown,
  etag: string | undefined,
): SourceAnswer {
  if (!isRecord(messages)) {
    throw new Error("the source did not answer an object of messages");
  }
  return { notModified: false, messages, etag };
}

/**
 * What a source function answered: an object of messages, its JSON text, a
 * `fetch` `Response` (its ETag kept, a `304` not modified) or
 * `{ notModified: true }`.
 *
 * @throws An `Error` for a response that failed, JSON that does not parse,
 * or messages that are not an object.
 */
async function readSourceAnswer(
  result: unknown,
  signal: AbortSignal,
): Promise<SourceAnswer> {
  if (result instanceof Response) {
    if (result.status === 304) return NOT_MODIFIED;
    if (!result.ok) throw new Error(`the source answered ${result.status}`);
    const etag = result.headers.get("etag") ?? undefined;
    return readSourceMessages(
      JSON.parse(await untilAborted(result.text(), signal)),
      etag,
    );
  }
  if (typeof result === "string") {
    return readSourceMessages(JSON.parse(result), undefined);
  }
  if (
    isRecord(result) &&
    "notModified" in result &&
    result.notModified === true
  ) {
    return NOT_MODIFIED;
  }
  return readSourceMessages(result, undefined);
}

/** A loaded locale's messages as the store keeps them. */
interface StoredSource {
  /** The messages, by full key: each checked before it is used. */
  readonly messages: object;
  /** The ETag of the load. */
  readonly etag: string | undefined;
  /** When it loaded, in milliseconds since the epoch. */
  readonly at: number;
}

/** What the store gave back for a locale's messages, when it is a usable copy. */
function readStoredSource(value: unknown): StoredSource | undefined {
  if (
    !isRecord(value) ||
    !("messages" in value) ||
    !isRecord(value.messages) ||
    !("at" in value) ||
    typeof value.at !== "number"
  ) {
    return undefined;
  }
  return {
    messages: value.messages,
    etag:
      "etag" in value && typeof value.etag === "string"
        ? value.etag
        : undefined,
    at: value.at,
  };
}

/** `value` when it has `get` and `set` functions (their signatures are not checked), `undefined` when it is `undefined`. @throws A `TypeError` for anything else. */
function readStore(value: unknown): I18nStore | undefined {
  if (value === undefined) return undefined;
  if (!isStore(value)) {
    throw new TypeError(
      `${FN}: cache.store must have get(key) and set(key, value, { ttl }) functions`,
    );
  }
  return value;
}

/** Whether `value` has `get` and `set` functions. */
function isStore(value: unknown): value is I18nStore {
  return (
    isRecord(value) &&
    "get" in value &&
    typeof value.get === "function" &&
    "set" in value &&
    typeof value.set === "function"
  );
}

/** `value` when it is a translator (a function, or an object with a `translate` function; their signatures are not checked). @throws A `TypeError` for anything else. */
function readTranslator(value: unknown): MachineTranslator | undefined {
  if (value === undefined) return undefined;
  if (!isTranslator(value)) {
    throw new TypeError(
      `${FN}: translate must be a function, or an object with a translate function`,
    );
  }
  return value;
}

/** One locale's source function and what it loaded. */
interface SourceState {
  /** The function. */
  readonly fn: SourceFunction;
  /** The messages it last loaded, checked; `undefined` before the first good load. */
  layer: Record<string, string> | undefined;
  /** The ETag of that load. */
  etag: string | undefined;
  /** When it loaded, in milliseconds since the epoch. */
  loadedAt: number;
  /** When a load last failed, or 0. */
  failedAt: number;
  /** The load in flight. */
  loading: Promise<void> | undefined;
  /** What the last load gave for keys the instance did not know, kept aside in case a package's keys are adopted later: `null` for a value that is not a string. */
  strays: Record<string, string | null> | undefined;
}

/** Reads `globalThis.console.warn`, at the call: a page may replace its console. */
const consoleWarn: NonNullable<TranslatorOptions["warn"]> = (
  message,
  details,
) => {
  // Optional, as before: a host may run without a console.
  globalThis.console?.warn(message, details);
};

/** A non-negative number option, or its default. @throws A `TypeError` naming it. */
function readNumberOption(
  value: unknown,
  name: string,
  fallback: number,
  minimum: number,
): number {
  if (value === undefined) return fallback;
  if (
    typeof value !== "number" ||
    !(value >= minimum) ||
    !Number.isFinite(value)
  ) {
    throw new TypeError(
      `${FN}: ${name} must be a number of at least ${minimum}`,
    );
  }
  return value;
}

/** `promise`, or a rejection as soon as `signal` aborts. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(readError(signal.reason));
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(readError(signal.reason));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(readError(error));
      },
    );
  });
}

/**
 * Makes an app's languages (see {@link I18nOptions}).
 *
 * @throws A `TypeError` naming the option for one that is malformed, and
 * naming the locale and the key for a message given in code that is not
 * usable: a key no catalogue has, ICU that does not parse, an argument or a
 * tag its English does not have, a plural without a category its locale
 * uses.
 */
export function createI18n<
  const C extends readonly AnyCatalogue[] = [],
  TGet = undefined,
  TSet = undefined,
>(options: I18nOptions<C, TGet, TSet> = {}): I18n {
  if (!isRecord(options)) {
    throw new TypeError(`${FN}: options must be an object`);
  }
  const read: ReadCatalogues | undefined =
    options.catalogues === undefined
      ? undefined
      : readCatalogues(options.catalogues, FN);
  // Mutable: a package's text (a UI's) adopts its keys into it.
  const english = new Map<string, string>(read?.english);
  /** The arguments and tags of keys adopted without their English (a UI in the browser). */
  const adoptedTable: Record<string, MessageTable[string]> = {};
  const warn = consoleWarn;

  const fallbackLocale =
    options.fallbackLocale === undefined
      ? "en"
      : canonicalLocale(options.fallbackLocale);
  if (fallbackLocale === undefined) {
    throw new TypeError(`${FN}: fallbackLocale must be a BCP 47 language tag`);
  }

  // Each locale's messages given in code, checked, and its source function.
  const statics = new Map<string, Readonly<Record<string, string>>>();
  const sources = new Map<string, SourceState>();
  if (options.messages !== undefined) {
    if (!isRecord(options.messages)) {
      throw new TypeError(
        `${FN}: messages must be an object of locales, each an object of keys, its JSON text or a function`,
      );
    }
    const given: Record<string, Messages<string> | string> = {};
    for (const [tag, value] of Object.entries(options.messages)) {
      if (!isLoader(value)) {
        given[tag] = value;
        continue;
      }
      const canonical = canonicalLocale(tag);
      if (canonical === undefined) {
        throw new TypeError(
          `${FN}: messages["${tag}"]: "${tag}" is not a BCP 47 language tag`,
        );
      }
      sources.set(canonical, {
        fn: value,
        layer: undefined,
        etag: undefined,
        loadedAt: 0,
        failedAt: 0,
        loading: undefined,
        strays: undefined,
      });
    }
    const givenMessages = readMessages(given, read?.table, read?.englishRecord);
    if (givenMessages.problems.length > 0) {
      throw new TypeError(`${FN}: ${givenMessages.problems.join("; ")}`);
    }
    for (const [tag, entries] of givenMessages.messages) {
      const canonical = canonicalLocale(tag)!;
      statics.set(canonical, { ...statics.get(canonical), ...entries });
    }
  }

  let offered: string[];
  if (options.locales === undefined) {
    offered = [
      ...new Set(["en", fallbackLocale, ...statics.keys(), ...sources.keys()]),
    ];
  } else {
    if (!Array.isArray(options.locales) || options.locales.length === 0) {
      throw new TypeError(
        `${FN}: locales must be a non-empty array of language tags`,
      );
    }
    const given = options.locales.map((each) => {
      const tag = canonicalLocale(each);
      if (tag === undefined) {
        throw new TypeError(
          `${FN}: each of locales must be a BCP 47 language tag (${JSON.stringify(each)} is not)`,
        );
      }
      return tag;
    });
    offered = [...new Set([...given, "en", fallbackLocale])];
  }
  const offeredSet: ReadonlySet<string> = new Set(offered);

  // Caching.
  const cacheOptions = options.cache ?? {};
  if (!isRecord(cacheOptions)) {
    throw new TypeError(`${FN}: cache must be an object`);
  }
  const ttl = readNumberOption(cacheOptions.ttl, "cache.ttl", 600_000, 0);
  const machineTtl = readNumberOption(
    cacheOptions.machineTtl,
    "cache.machineTtl",
    2_592_000_000,
    0,
  );
  const timeoutMs = readNumberOption(
    cacheOptions.timeoutMs,
    "cache.timeoutMs",
    10_000,
    1,
  );
  const refreshInterval =
    cacheOptions.refreshInterval === undefined
      ? undefined
      : readNumberOption(
          cacheOptions.refreshInterval,
          "cache.refreshInterval",
          0,
          1,
        );
  const store = readStore(cacheOptions.store);
  const limits = resolveLimits(options.limits, FN);

  const closing = new AbortController();
  const listeners = new Set<(locale: string) => void>();
  const texts = new Map<string, LocaleTextHandle>();
  const remembered = new Map<string, string>();
  const told = new Set<string>();

  // Machine translation.
  const translator = readTranslator(options.translate);
  const machine: Machine | undefined =
    translator === undefined
      ? undefined
      : createMachine({
          translator,
          limiter: createLimiter(limits, warn, FN),
          store,
          machineTtl,
          signal: closing.signal,
          warn,
          arrived: (locale) => changed(locale),
          fn: FN,
        });

  /** The tags a locale's messages are looked up along, most specific first. */
  const chainOf = (locale: string): string[] => [
    ...new Set([...localeChain(locale, fallbackLocale), "en"]),
  ];

  /** The layers of `locale`'s formatter. */
  const layersOf = (locale: string): MessageLayer[] => {
    const out: MessageLayer[] = [];
    for (const tag of chainOf(locale)) {
      const fixed = statics.get(tag);
      if (fixed !== undefined) out.push(fixed);
      const loaded = sources.get(tag)?.layer;
      if (loaded !== undefined) out.push(loaded);
      if (machine !== undefined) out.push(machine.layer(tag));
    }
    return out;
  };

  const formatterOf = (locale: string): Translator =>
    createTranslator({ locale, layers: layersOf(locale), warn });

  const notify = (locale: string): void => {
    for (const listener of [...listeners]) {
      try {
        listener(locale);
      } catch (error) {
        warn(`${FN}: a subscribe() listener threw`, { locale, error });
      }
    }
  };

  /** The text of every locale whose chain holds `tag` formats with what `tag` has now. */
  function changed(tag: string): void {
    for (const [locale, handle] of texts) {
      if (!chainOf(locale).includes(tag)) continue;
      handle.swap(formatterOf(locale));
      notify(locale);
    }
  }

  /** Whether `key` has a translation in `locale` itself or a less specific tag of it. */
  const hasOwn = (locale: string, key: string): boolean => {
    for (const tag of truncations(locale)) {
      if (statics.get(tag)?.[key] !== undefined) return true;
      if (sources.get(tag)?.layer?.[key] !== undefined) return true;
    }
    return false;
  };

  /** Whether a source of `locale` or a less specific tag is loading for the first time. */
  const firstLoading = (locale: string): boolean => {
    for (const tag of truncations(locale)) {
      const state = sources.get(tag);
      if (state?.layer === undefined && state?.loading !== undefined)
        return true;
    }
    return false;
  };

  /** The hook that asks for a machine translation of a key `locale` lacks; none without a translator, or for English. */
  const onUseOf = (locale: string): AskHook | undefined => {
    if (machine === undefined || locale.split("-")[0] === "en")
      return undefined;
    // Each key asked, with its request's promise; `null` for one the
    // locale had when it was asked.
    const asked = new Map<string, Promise<void> | null>();
    return (key, englishText) => {
      if (closing.signal.aborted) return undefined;
      const known = asked.get(key);
      if (known !== undefined) return known ?? undefined;
      // What a first load brings is not asked for: ask once it has settled.
      if (firstLoading(locale)) return undefined;
      if (hasOwn(locale, key)) {
        asked.set(key, null);
        return undefined;
      }
      const request = machine.request(locale, key, englishText).then(() => {
        if (machine.layer(locale)[key] === undefined) asked.delete(key);
      });
      asked.set(key, request);
      return request;
    };
  };

  /**
   * Why the loaded message `value` of `key` in `tag` cannot be used, or
   * `undefined` when it can. A key the instance does not know is kept in
   * `strays` (`null` for a value that is not a string).
   */
  const checkLoaded = (
    tag: string,
    key: string,
    value: unknown,
    strays: Record<string, string | null> | undefined,
  ): string | undefined => {
    const englishText = english.get(key);
    if (englishText === undefined && Object.hasOwn(adoptedTable, key)) {
      const found = messagesProblems(
        { [tag]: { [key]: value } },
        { [key]: adoptedTable[key]! },
      )[0];
      // Its first words name the place, which the warning says itself.
      const place = `messages[${JSON.stringify(tag)}][${JSON.stringify(key)}]`;
      return found?.startsWith(place)
        ? found.slice(place.length).replace(/^:? /, "")
        : found;
    }
    if (read !== undefined && englishText === undefined) {
      if (strays !== undefined) {
        strays[key] = typeof value === "string" ? value : null;
      }
      return "there is no message with this key";
    }
    if (englishText !== undefined) {
      return arrivalProblem(tag, englishText, value);
    }
    if (typeof value !== "string" || value === "") {
      return "it is not a non-empty string";
    }
    try {
      parsed(value);
    } catch (error) {
      return readErrorMessage(error);
    }
    return undefined;
  };

  /** Drops what a loaded locale's messages cannot use, telling each problem once. */
  const checked = (
    tag: string,
    messages: object,
    strays?: Record<string, string | null>,
  ): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(messages)) {
      const problem = checkLoaded(tag, key, value, strays);
      if (problem === undefined) {
        // Every check refuses a value that is not a string.
        if (typeof value === "string") out[key] = value;
        continue;
      }
      const id = `${tag}\u0000${key}`;
      if (told.has(id)) continue;
      told.add(id);
      warn(`${FN}: the loaded ${tag} message ${key} is not used: ${problem}`, {
        locale: tag,
        key,
      });
    }
    return out;
  };

  /** Each catalogue entry, one at a time. */
  async function* englishEntries(): AsyncGenerator<EnglishEntry> {
    for (const [key, message] of english) yield { key, message };
  }

  /** The translations `translate()` resolved with: already checked. */
  const translatedLayers = new WeakMap<object, Record<string, string>>();

  const helpersFor = (
    tag: string,
    state: SourceState,
    signal: AbortSignal,
  ): SourceHelpers => ({
    english: englishEntries,
    translate: async (stream, lang) => {
      if (machine === undefined) {
        throw new TypeError(
          `${FN}: translate() in a source needs the translate option`,
        );
      }
      const target = canonicalLocale(lang);
      if (target === undefined) {
        throw new TypeError(`${FN}: "${lang}" is not a BCP 47 language tag`);
      }
      const result = await machine.bulk(
        stream,
        target,
        (key) => {
          for (const each of truncations(target)) {
            if (statics.get(each)?.[key] !== undefined) return true;
          }
          return false;
        },
        signal,
      );
      translatedLayers.set(result, result);
      return result;
    },
    signal,
    ...(state.etag === undefined ? {} : { etag: state.etag }),
  });

  /** Keeps a good load of `tag`, in memory and in the store. */
  const accept = (
    tag: string,
    state: SourceState,
    layer: Record<string, string>,
    etag: string | undefined,
    at: number,
    persist: boolean,
  ): void => {
    state.layer = layer;
    state.etag = etag;
    state.loadedAt = at;
    state.failedAt = 0;
    if (persist && store !== undefined) {
      void store
        .set(
          `i18n:src:${tag}`,
          { messages: layer, etag: etag ?? null, at },
          { ttl },
        )
        .catch((error: unknown) =>
          warn(`${FN}: the store refused the messages of ${tag}`, {
            locale: tag,
            error,
          }),
        );
    }
    changed(tag);
  };

  /** What the store keeps for `tag`, when it is a usable copy. */
  const fromStore = async (tag: string): Promise<StoredSource | undefined> => {
    if (store === undefined) return undefined;
    try {
      return readStoredSource(await store.get(`i18n:src:${tag}`));
    } catch {
      return undefined;
    }
  };

  /** Loads `tag`'s source function, one load at a time. */
  const load = (tag: string): Promise<void> => {
    const state = sources.get(tag)!;
    if (state.loading !== undefined) return state.loading;
    if (closing.signal.aborted) return Promise.resolve();
    const signal = AbortSignal.any([
      closing.signal,
      AbortSignal.timeout(timeoutMs),
    ]);
    const run = async (): Promise<void> => {
      if (state.layer === undefined) {
        const kept = await fromStore(tag);
        if (kept !== undefined) {
          const strays: Record<string, string | null> = {};
          accept(
            tag,
            state,
            checked(tag, kept.messages, strays),
            kept.etag,
            kept.at,
            false,
          );
          state.strays = strays;
          if (Date.now() - kept.at < ttl) return;
        }
      }
      const answer = await readSourceAnswer(
        // A source may answer directly (a synchronous `bun:sqlite` query) or
        // with a promise.
        await untilAborted(
          Promise.resolve(state.fn(tag, helpersFor(tag, state, signal))),
          signal,
        ),
        signal,
      );
      if (answer.notModified) {
        if (state.layer === undefined) {
          throw new Error("the source answered not modified with nothing kept");
        }
        accept(tag, state, state.layer, state.etag, Date.now(), true);
        return;
      }
      const strays: Record<string, string | null> = {};
      const layer =
        translatedLayers.get(answer.messages) ??
        checked(tag, answer.messages, strays);
      state.strays = strays;
      accept(tag, state, layer, answer.etag, Date.now(), true);
    };
    state.loading = run()
      .catch((error: unknown) => {
        state.failedAt = Date.now();
        if (closing.signal.aborted) return;
        warn(
          `${FN}: the messages of ${tag} did not load; ${state.layer === undefined ? "the text falls back" : "the last copy is kept"}`,
          { locale: tag, error },
        );
      })
      .finally(() => {
        state.loading = undefined;
      });
    return state.loading;
  };

  /** Starts the loads `locale` needs: a first load, a stale copy's reload, or a failed load's retry after `limits.cooldownMs`. */
  const ensure = (locale: string): void => {
    if (sources.size === 0 || closing.signal.aborted) return;
    const now = Date.now();
    for (const tag of chainOf(locale)) {
      const state = sources.get(tag);
      if (state === undefined || state.loading !== undefined) continue;
      if (state.failedAt !== 0 && now - state.failedAt < limits.cooldownMs) {
        continue;
      }
      if (state.layer === undefined || now - state.loadedAt >= ttl) {
        void load(tag);
      }
    }
  };

  /** The offered locale `locale` resolves to. */
  const resolve = (locale: string): string => {
    const tag = canonicalLocale(locale);
    return tag === undefined
      ? fallbackLocale
      : (lookupLocale([tag], offeredSet) ?? fallbackLocale);
  };

  const handleOf = (resolved: string): LocaleTextHandle => {
    let handle = texts.get(resolved);
    if (handle === undefined) {
      const ask = onUseOf(resolved);
      // The request's promise never rejects: nothing waits on it here.
      const onUse: UseHook | undefined =
        ask === undefined
          ? undefined
          : (key, englishText) => {
              void ask(key, englishText);
            };
      handle = createLocaleText(formatterOf(resolved), english, onUse);
      texts.set(resolved, handle);
    }
    return handle;
  };

  const forLocale = (locale: string): LocaleText => {
    let resolved = remembered.get(locale);
    if (resolved === undefined) {
      resolved = resolve(locale);
      if (remembered.size < MAX_REMEMBERED) remembered.set(locale, resolved);
    }
    ensure(resolved);
    return handleOf(resolved).text;
  };

  const negotiate = (
    header: string | null | undefined,
    negotiateOptions: NegotiateOptions = {},
  ): string => {
    const stored = negotiateOptions.stored;
    if (typeof stored === "string" && stored !== "") {
      const tag = canonicalLocale(stored);
      if (tag !== undefined && offeredSet.has(tag)) return tag;
    }
    if (typeof header !== "string" || header === "") return fallbackLocale;
    return (
      lookupLocale(parseAcceptLanguage(header), offeredSet) ?? fallbackLocale
    );
  };

  /** The hook `ask` uses per offered locale: one set of keys asked for each. */
  const askHooks = new Map<string, AskHook | undefined>();

  /** The English of the catalogues `ready()` was given, read once each. */
  const readyCatalogues = new WeakMap<object, ReadonlyMap<string, string>>();

  const ready: I18n["ready"] = (locale, readyOptions = {}) => {
    const resolved = resolve(locale);
    const limit = readNumberOption(
      readyOptions.timeoutMs,
      "ready: timeoutMs",
      timeoutMs,
      0,
    );
    let keys: ReadonlyMap<string, string> = english;
    if (readyOptions.catalogues !== undefined) {
      const given = readyOptions.catalogues;
      keys =
        readyCatalogues.get(given) ?? readCatalogues(given, "ready").english;
      readyCatalogues.set(given, keys);
    }
    handleOf(resolved);
    const work = async (): Promise<void> => {
      ensure(resolved);
      const loads = chainOf(resolved)
        .map((tag) => sources.get(tag)?.loading)
        .filter((each) => each !== undefined);
      await Promise.all(loads);
      if (machine === undefined || resolved.split("-")[0] === "en") return;
      const asked: Promise<void>[] = [];
      for (const [key, englishText] of keys) {
        if (!hasOwn(resolved, key)) {
          asked.push(machine.request(resolved, key, englishText));
        }
      }
      await Promise.all(asked);
    };
    return new Promise<void>((done, fail) => {
      const timer = setTimeout(
        () =>
          fail(
            new Error(`${FN}: ${resolved} was not ready within ${limit} ms`),
          ),
        limit,
      );
      work().then(
        () => {
          clearTimeout(timer);
          done();
        },
        (error: unknown) => {
          clearTimeout(timer);
          fail(readError(error));
        },
      );
    });
  };

  const refresh: I18n["refresh"] = async (locale) => {
    const tags =
      locale === undefined
        ? [...sources.keys()]
        : chainOf(resolve(locale)).filter((tag) => sources.has(tag));
    await Promise.all(tags.map((tag) => load(tag)));
  };

  let interval: ReturnType<typeof setInterval> | undefined;
  if (refreshInterval !== undefined && sources.size > 0) {
    interval = setInterval(() => void refresh(), refreshInterval);
    unrefTimer(interval);
  }

  const i18n: I18n = {
    negotiate,
    forLocale,
    ready,
    refresh,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    provenance: (locale, key) => machine?.provenance(resolve(locale), key),
    close: () => {
      if (interval !== undefined) clearInterval(interval);
      closing.abort(new Error(`${FN}: the instance closed`));
    },
  };
  registerInternals(i18n, {
    locales: Object.freeze([...offered]),
    fallbackLocale,
    chainOf,
    // A human translation wins over a machine one, and code over a source.
    messagesOf: (tag) => ({
      ...machine?.layer(tag),
      ...sources.get(tag)?.layer,
      ...statics.get(tag),
    }),
    english,
    translatorOf: (locale) => {
      forLocale(locale);
      return handleOf(resolve(locale)).translator;
    },
    loaded: async (locale) => {
      ensure(locale);
      await Promise.all(
        chainOf(locale).map((tag) => sources.get(tag)?.loading),
      );
    },
    adopt: (keys) => {
      for (const [key, englishText] of keys.english ?? []) {
        if (!english.has(key)) english.set(key, englishText);
      }
      for (const [key, entry] of Object.entries(keys.table ?? {})) {
        if (!english.has(key)) adoptedTable[key] = entry;
      }
      // What a source loaded for these keys before they were known.
      for (const [tag, state] of sources) {
        const strays = state.strays;
        if (strays === undefined || state.layer === undefined) continue;
        const known: Record<string, string | null> = {};
        let count = 0;
        for (const [key, text] of Object.entries(strays)) {
          if (english.has(key) || Object.hasOwn(adoptedTable, key)) {
            known[key] = text;
            count += 1;
          }
        }
        if (count === 0) continue;
        state.strays = Object.fromEntries(
          Object.entries(strays).filter(([key]) => !Object.hasOwn(known, key)),
        );
        state.layer = { ...checked(tag, known), ...state.layer };
        changed(tag);
      }
    },
    ask: (locale, key, englishText) => {
      const resolved = resolve(locale);
      let hook = askHooks.get(resolved);
      if (hook === undefined && !askHooks.has(resolved)) {
        hook = onUseOf(resolved);
        askHooks.set(resolved, hook);
      }
      return hook?.(key, englishText);
    },
    translates: machine !== undefined,
    translateTimeoutMs: limits.timeoutMs,
  });
  return i18n;
}
