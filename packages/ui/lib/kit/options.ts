/**
 * The option checks every UI's server function (`jobsUi()`, `securityUi()`, `docsUi()`)
 * shares: the mount path, the theme, the layout, the CSRF header name, and the options
 * every UI takes (`title`, `middleware`, `authorize`, `dev`). Each throws the
 * caller's error ({@link ConfigFail}), so `jobsUi()` keeps throwing @bunnery/jobs'
 * `ConfigError` and `docsUi()` @bunnery/common's; nothing here imports a domain
 * package.
 */
import type { RouterHandler } from "@bunnery/common";
import type { JsonValue } from "@bunnery/contract";
import type { I18n, MessagesSource } from "@bunnery/i18n";
import { parseJson } from "@bunnery/common";
import { createI18n } from "@bunnery/i18n";
import { internalsOf } from "@bunnery/i18n/lib/internals";
import type {
  UiAlign,
  UiDensity,
  UiLayout,
  UiLayoutOptions,
  UiLayoutScope,
  UiTheme,
} from "./browser/shared";
import type { UiShell } from "./browser/mount";
import type { ConfigFail } from "./browser/mountPath";
import { DEFAULT_PAGE_SHELL, isUiShell } from "./browser/mount";
import { DEFAULT_UI_LAYOUT, MIN_UI_MAX_WIDTH } from "./browser/shared";
import type { MessageTable } from "./browser/i18n/check";
import type {
  UiI18nConfig,
  UiLocaleOptions,
  UiMessages,
} from "./browser/i18n/types";
import type { UiAuthorize } from "./serve";
import { messagesProblems, offeredLocales } from "./browser/i18n/check";
import { canonicalLocale, localeDirection } from "./browser/i18n/locale";
import { PSEUDO_LOCALES } from "./browser/i18n/pseudo";

/** The locale a missing message falls back to when `fallbackLocale` is unset. */
export const DEFAULT_FALLBACK_LOCALE = "en";

/** The path under a UI's `basePath` its page fetches a host's languages from: `<basePath>/i18n/<locale>.json`. */
export const MESSAGES_SUBPATH = "/i18n";

// The mount-path rule and the error factory type live in the browser kit
// (#966), so a browser entry (`securityStepUpUrl`) can apply the rule
// without this module's @bunnery/common types; re-exported here unchanged.
export type { ConfigFail } from "./browser/mountPath";
export { normalizeMountPath } from "./browser/mountPath";

/** A header name (an RFC 9110 token). */
const HEADER_NAME = /^[!#$%&'*+.^`|~\w-]+$/;

/** Validates `theme`, defaulting to `"system"`. */
export function resolveTheme(
  value: UiTheme | undefined,
  fail: ConfigFail,
): UiTheme {
  if (value === undefined) {
    return "system";
  }
  if (value === "system" || value === "light" || value === "dark") {
    return value;
  }
  throw fail(`theme must be "system", "light" or "dark"`, { value });
}

/** The keys of the `layout` option, in the order its messages list them. */
const LAYOUT_KEYS = ["align", "scope", "maxWidth", "density"] as const;

/** Every `layout.align`. */
const ALIGNS: readonly UiAlign[] = ["left", "center", "right"];

/** Every `layout.scope`. */
const SCOPES: readonly UiLayoutScope[] = ["content", "page"];

/** Every `layout.density`. */
const DENSITIES: readonly UiDensity[] = ["compact", "comfortable"];

/**
 * Validates the `layout` option (#785): unset, or an object of `align`,
 * `scope`, `maxWidth` and `density`, each defaulting to {@link DEFAULT_UI_LAYOUT}'s when
 * left out (`undefined`; an explicit `null` is refused).
 * `what` names the option in the message (@bunnery/common's self-hosted viewer
 * prefixes its document's name).
 */
export function resolveLayout(
  value: UiLayoutOptions | undefined,
  fail: ConfigFail,
  what = "layout",
): UiLayout {
  if (value === undefined) return { ...DEFAULT_UI_LAYOUT };
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw fail(
      `${what} must be an object of { align?, scope?, maxWidth?, density? }`,
      {
        value,
      },
    );
  }
  const given = value;
  const unknown = Object.keys(given).filter(
    (key) => !LAYOUT_KEYS.some((name) => name === key),
  );
  if (unknown.length > 0) {
    throw fail(
      `${what}: unknown key${unknown.length === 1 ? "" : "s"} ${unknown.map((key) => `"${key}"`).join(", ")} (known: ${LAYOUT_KEYS.join(", ")})`,
      { keys: unknown },
    );
  }
  const align =
    given.align === undefined ? DEFAULT_UI_LAYOUT.align : given.align;
  if (!ALIGNS.includes(align)) {
    throw fail(`${what}.align must be "left", "center" or "right"`, {
      value: given.align,
    });
  }
  const scope =
    given.scope === undefined ? DEFAULT_UI_LAYOUT.scope : given.scope;
  if (!SCOPES.includes(scope)) {
    throw fail(`${what}.scope must be "content" or "page"`, {
      value: given.scope,
    });
  }
  const maxWidth =
    given.maxWidth === undefined ? DEFAULT_UI_LAYOUT.maxWidth : given.maxWidth;
  if (
    typeof maxWidth !== "number" ||
    !Number.isSafeInteger(maxWidth) ||
    maxWidth < MIN_UI_MAX_WIDTH
  ) {
    throw fail(
      `${what}.maxWidth must be a whole number of CSS pixels, at least ${MIN_UI_MAX_WIDTH}`,
      { value: given.maxWidth },
    );
  }
  const density =
    given.density === undefined ? DEFAULT_UI_LAYOUT.density : given.density;
  if (!DENSITIES.includes(density)) {
    throw fail(`${what}.density must be "compact" or "comfortable"`, {
      value: given.density,
    });
  }
  return { align, scope, maxWidth, density };
}

/**
 * Validates the `shell` option: how much of its own frame
 * the UI draws, `"full"` (the default: its header and side nav), `"tabs"` or
 * `"none"`.
 */
export function resolveShell(
  value: UiShell | undefined,
  fail: ConfigFail,
): UiShell {
  if (value === undefined) return DEFAULT_PAGE_SHELL;
  if (isUiShell(value)) return value;
  throw fail(`shell must be "full", "tabs" or "none"`, { value });
}

/**
 * Validates `csrfHeader`: a header name, or `false` for none. Unset, it is
 * `fallback()` (the jobs UI asks its API; the docs viewer has none).
 */
export function resolveCsrfHeader(
  value: string | false | undefined,
  fallback: () => string | null,
  fail: ConfigFail,
): string | null {
  if (value === undefined) {
    return fallback();
  }
  if (value === false) {
    return null;
  }
  if (typeof value !== "string" || !HEADER_NAME.test(value)) {
    throw fail("csrfHeader must be a header name or false", { value });
  }
  return value;
}

/** Fails unless `options` is an object; `fn` names the function (`"jobsUi()"`). */
export function requireOptionsObject(
  options: object,
  fn: string,
  fail: ConfigFail,
): void {
  if (typeof options !== "object" || options === null) {
    throw fail(`${fn} needs an options object`, {});
  }
}

/** The options every UI takes, as a caller passes them; checked at run time too, for a caller without types. */
export interface CommonUiOptionsInput {
  /** The page title; must be a non-empty string. */
  title?: string;
  /** Handlers run before every route; must be an array of functions. */
  middleware?: readonly RouterHandler[];
  /** The access check; must be a function when set (each UI's own context). */
  authorize?: UiAuthorize<never>;
  /** Where the bundle comes from; must be a boolean when set. */
  dev?: boolean;
}

/** {@link CommonUiOptionsInput} once checked. */
export interface CommonUiOptions {
  /** The page title, `defaultTitle` when unset. */
  title: string;
  /** Handlers run before every route, `[]` when unset. */
  middleware: RouterHandler[];
}

/**
 * Checks `title`, `middleware`, `authorize` and `dev`, in that order, and
 * returns the first two resolved.
 */
export function resolveCommonOptions(
  options: CommonUiOptionsInput,
  defaultTitle: string,
  fail: ConfigFail,
): CommonUiOptions {
  const title = options.title ?? defaultTitle;
  if (typeof title !== "string" || title.trim() === "") {
    throw fail("title must be a non-empty string", { title });
  }
  const middleware = options.middleware ?? [];
  if (
    !isList(middleware) ||
    !middleware.every((handler) => typeof handler === "function")
  ) {
    throw fail("middleware must be an array of functions", {});
  }
  if (
    options.authorize !== undefined &&
    typeof options.authorize !== "function"
  ) {
    throw fail("authorize must be a function", {});
  }
  if (options.dev !== undefined && typeof options.dev !== "boolean") {
    throw fail("dev must be a boolean", { dev: options.dev });
  }
  return { title, middleware: [...middleware] };
}

/** The language options as a caller passes them (`UiLocaleOptions`); checked at run time too, for a caller without types. */
export type UiLocaleOptionsInput = UiLocaleOptions;

/** What {@link resolveI18n} checks a UI's messages against, and where its page fetches them. */
export interface I18nCatalogue {
  /** The languages the UI has built in besides English (its generated list). Default: none. */
  builtIn?: readonly string[];
  /** The UI's keys and what each English message uses; without one, keys and arguments are not checked. */
  table?: MessageTable;
  /** The UI's English by key (its generated `english.gen.json`): what an app's `i18n` machine-translates for it. Default: none. */
  english?: Readonly<Record<string, string>>;
  /** Offer the pseudo-locales (`en-XA`, `ar-XB`) too: the UI's `dev: true`. Default: `false`; `locales` can still name them. */
  dev?: boolean;
  /** The UI's mount path: its page fetches a host's other languages from `<basePath>/i18n/<locale>.json`. Without it the page has only the messages its config carries. */
  basePath?: string;
  /** The header the UI's page sends for a CSRF check, or `null` for none: it reports the keys it lacks with it. Default: `null`. */
  csrfHeader?: string | null;
}

/** Every `machineTranslation`. */
const MACHINE_TRANSLATIONS = ["on-demand", "ahead", "off"] as const;

/** A checked `machineTranslation`. */
export type UiMachineTranslation = (typeof MACHINE_TRANSLATIONS)[number];

/**
 * Where a served UI's messages come from besides its config: the app's
 * `i18n`, or, for source functions in `messages`, an instance made for
 * them. The UI's keys are adopted into it.
 */
export interface UiLanguageSource {
  /** The instance. */
  readonly i18n: I18n;
  /** The UI's English by key: what is machine-translated for it. */
  readonly english: ReadonlyMap<string, string>;
  /** The languages the UI has built in besides English: a locale whose chain reaches one has every key, and is not machine-translated. */
  readonly builtIn: readonly string[];
  /** When the instance's translator is asked for the UI's keys a language lacks: the checked `machineTranslation`. */
  readonly machineTranslation: UiMachineTranslation;
}

/** The language options checked: the config's `i18n`, and the instance its messages also come from, if any. */
export interface ResolvedUiLanguage {
  /** The config's `i18n`. */
  readonly config: UiI18nConfig;
  /** The instance, with `i18n` or a source function given; `undefined` otherwise. */
  readonly source: UiLanguageSource | undefined;
}

/**
 * Validates the language options every UI takes (`locale`,
 * `fallbackLocale`, `locales`, `messages`, `machineTranslation`;
 * `UiLocaleOptions`) into the config's `i18n`: each tag canonical; `locale` `"auto"` or one of
 * `locales`; every message a non-empty string in ICU that parses and, with
 * a `table`, under one of the UI's keys and using only the arguments and
 * tags its English message has. The page starts in the option's locale, or
 * `fallbackLocale` for `"auto"` until a request's `Accept-Language` is read.
 */
export function resolveI18n(
  options: UiLocaleOptionsInput,
  fail: ConfigFail,
  catalogue: I18nCatalogue = {},
): UiI18nConfig {
  return resolveUiLanguage(options, fail, catalogue).config;
}

/**
 * {@link resolveI18n}, with the instance a served UI's messages also come
 * from: the app's `i18n` (its locales and fallback the UI's, `locales` and
 * `fallbackLocale` refused beside it), or one made for the source functions
 * of `messages`. A locale's JSON text is read here, as its object.
 */
export function resolveUiLanguage(
  options: UiLocaleOptionsInput,
  fail: ConfigFail,
  catalogue: I18nCatalogue = {},
): ResolvedUiLanguage {
  const tag = (value: string, message: string): string => {
    const canonical = canonicalLocale(value);
    if (canonical === undefined) throw fail(message, { value });
    return canonical;
  };
  const instance = options.i18n;
  const internals = instance === undefined ? undefined : internalsOf(instance);
  if (instance !== undefined) {
    if (internals === undefined) {
      throw fail("i18n must be an instance createI18n() made", {
        value: instance,
      });
    }
    for (const name of ["locales", "fallbackLocale"] as const) {
      if (options[name] !== undefined) {
        throw fail(
          `${name} comes from i18n: give it to createI18n(), not beside i18n`,
          { [name]: options[name] },
        );
      }
    }
  }
  const machineTranslation = options.machineTranslation ?? "on-demand";
  if (!MACHINE_TRANSLATIONS.includes(machineTranslation)) {
    throw fail(`machineTranslation must be "on-demand", "ahead" or "off"`, {
      value: options.machineTranslation,
    });
  }
  if (
    options.machineTranslation !== undefined &&
    internals?.translates !== true
  ) {
    throw fail("machineTranslation needs i18n with a translator", {
      machineTranslation: options.machineTranslation,
    });
  }
  const option =
    options.locale === undefined || options.locale === "auto"
      ? "auto"
      : tag(
          options.locale,
          `locale must be "auto" or a BCP 47 language tag ("fr", "pt-BR"), not ${JSON.stringify(options.locale)}`,
        );
  const fallbackLocale =
    internals !== undefined
      ? internals.fallbackLocale
      : options.fallbackLocale === undefined
        ? DEFAULT_FALLBACK_LOCALE
        : tag(
            options.fallbackLocale,
            `fallbackLocale must be a BCP 47 language tag ("en"), not ${JSON.stringify(options.fallbackLocale)}`,
          );
  let given: string[] | undefined =
    internals === undefined ? undefined : [...internals.locales];
  if (options.locales !== undefined) {
    if (!isList(options.locales) || options.locales.length === 0) {
      throw fail("locales must be a non-empty array of BCP 47 language tags", {
        value: options.locales,
      });
    }
    given = [
      ...new Set(
        options.locales.map((each) =>
          tag(
            each,
            `locales: ${JSON.stringify(each)} is not a BCP 47 language tag`,
          ),
        ),
      ),
    ];
  }
  // A locale's JSON text is its object; a function is loaded per request.
  const statics: Record<string, JsonValue | UiMessages[string]> = {};
  const functions: Record<string, SourceFunction> = {};
  if (isPlainObject(options.messages)) {
    for (const [locale, value] of Object.entries(options.messages)) {
      if (typeof value === "function") {
        if (instance !== undefined) {
          throw fail(
            `messages[${JSON.stringify(locale)}] is a function: with i18n, give source functions to createI18n()`,
            { locale },
          );
        }
        const canonical = tag(
          locale,
          `messages[${JSON.stringify(locale)}]: ${JSON.stringify(locale)} is not a BCP 47 language tag`,
        );
        functions[canonical] = value;
      } else if (typeof value === "string") {
        try {
          statics[locale] = parseJson(value);
        } catch (error) {
          throw fail(
            `messages[${JSON.stringify(locale)}] is not JSON: ${error instanceof Error ? error.message : String(error)}`,
            { locale },
          );
        }
      } else {
        statics[locale] = value;
      }
    }
  }
  const problems = messagesProblems(
    options.messages === undefined || !isPlainObject(options.messages)
      ? options.messages
      : statics,
    catalogue.table,
  );
  if (problems.length > 0) {
    throw fail(
      problems.length === 1
        ? problems[0]!
        : `${problems[0]!} (and ${problems.length - 1} more problem${problems.length === 2 ? "" : "s"})`,
      { problems },
    );
  }
  const messages: Record<string, Record<string, string>> = {};
  for (const [locale, entries] of Object.entries(statics)) {
    const canonical = canonicalLocale(locale)!;
    messages[canonical] = { ...messages[canonical], ...stringsOf(entries) };
  }
  const locales = offeredLocales(
    given,
    [
      DEFAULT_FALLBACK_LOCALE,
      ...(catalogue.builtIn ?? []),
      ...(catalogue.dev === true ? PSEUDO_LOCALES : []),
    ],
    {
      ...messages,
      ...Object.fromEntries(Object.keys(functions).map((each) => [each, {}])),
    },
    option,
  );
  if (option !== "auto" && !locales.includes(option)) {
    throw fail(
      `locale ${option} is not one of locales (${locales.join(", ")})`,
      { locale: option, locales },
    );
  }
  const locale = option === "auto" ? fallbackLocale : option;
  const config: UiI18nConfig = {
    option,
    locale,
    dir: localeDirection(locale),
    fallbackLocale,
    locales,
    messages,
    messagesPath:
      catalogue.basePath === undefined
        ? null
        : `${catalogue.basePath}${MESSAGES_SUBPATH}`,
    onDemand:
      machineTranslation === "on-demand" &&
      internals?.translates === true &&
      catalogue.basePath !== undefined
        ? { csrfHeader: catalogue.csrfHeader ?? null }
        : null,
  };
  // Checked above: internalsOf() knows it.
  const sourceI18n: I18n | undefined =
    instance ??
    (Object.keys(functions).length === 0
      ? undefined
      : createI18n({ locales, fallbackLocale, messages: functions }));
  if (sourceI18n === undefined) return { config, source: undefined };
  const english = new Map(Object.entries(catalogue.english ?? {}));
  internalsOf(sourceI18n)!.adopt({ english, table: catalogue.table });
  return {
    config,
    source: {
      i18n: sourceI18n,
      english,
      builtIn: catalogue.builtIn ?? [],
      machineTranslation,
    },
  };
}

/** Whether `value` is an array, its declared type kept (`Array.isArray` would read it as `any[]`). */
function isList<T>(value: T): boolean {
  return Array.isArray(value);
}

/** Whether `value` is a non-null object that is not an array. */
function isPlainObject<T>(value: T): value is T & object {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A locale's messages, checked by `messagesProblems()`: its strings by key. */
function stringsOf(
  entries: JsonValue | UiMessages[string],
): Record<string, string> {
  const strings: Record<string, string> = {};
  if (typeof entries !== "object" || entries === null) return strings;
  for (const [key, text] of Object.entries(entries)) {
    if (typeof text === "string") strings[key] = text;
  }
  return strings;
}

/** A source function of `messages`, as `createI18n()` takes it. */
type SourceFunction = Exclude<MessagesSource, string | UiMessages[string]>;

/** A frozen copy of a UI's config, nested objects included (one level, as the configs are). */
export function freezeConfig<T extends object>(config: T): Readonly<T> {
  for (const value of Object.values(config)) {
    if (typeof value === "object" && value !== null) {
      Object.freeze(value);
    }
  }
  return Object.freeze(config);
}
