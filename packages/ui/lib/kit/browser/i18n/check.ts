/**
 * Checking the language options: the shape a mount checks at once, and the
 * full check of a host's messages against a UI's table of keys, which the
 * server functions run at start and `checkMessages()` runs in a host's own
 * test (@bunnery/i18n's, re-exported here). Browser-safe and pure: nothing
 * done at load.
 */
import type { I18n, MessagesSource } from "@bunnery/i18n";
import type { I18nInternals } from "@bunnery/i18n/lib/internals";
import type { UiLocaleOptions, UiMessages } from "./types";
import { isRecord } from "@bunnery/i18n/lib/core/check";
import { internalsOf } from "@bunnery/i18n/lib/internals";
import { canonicalLocale } from "./locale";

export type { MessageEntry, MessageTable } from "@bunnery/i18n/lib/core/check";
export { messagesProblems } from "@bunnery/i18n/lib/core/check";

/** The language options of a mount or an embed, checked for shape: each locale canonical, `messages` as given. */
export interface MountLocale {
  /** `"auto"`, or the option's canonical tag. */
  locale: string;
  /** The canonical `fallbackLocale`. */
  fallbackLocale: string;
  /** The canonical `locales`, or `undefined` for the default. */
  locales: readonly string[] | undefined;
  /** The host's messages given as objects or JSON text, keys canonical. */
  messages: UiMessages;
  /** The host's source functions, by canonical locale: each called the first time its locale is shown. */
  sources: Readonly<Record<string, MountSourceFunction>>;
  /** The app's `i18n` and its internals, when given. */
  i18n:
    { readonly instance: I18n; readonly internals: I18nInternals } | undefined;
  /** The checked `machineTranslation`: `"on-demand"` unless given. */
  machineTranslation: "on-demand" | "ahead" | "off";
}

/** Every `machineTranslation`. */
const MACHINE_TRANSLATIONS = ["on-demand", "ahead", "off"] as const;

/** A source function of a mount's `messages`. */
export type MountSourceFunction = Exclude<
  MessagesSource,
  string | UiMessages[string]
>;

/** Whether `value` is a served page's own language config (`ui.config.i18n`), not an app's instance. */
function isPageLanguage(value: I18n | undefined): boolean {
  return (
    isRecord(value) &&
    "option" in value &&
    typeof value.option === "string" &&
    Object.hasOwn(value, "messagesPath") &&
    internalsOf(value) === undefined
  );
}

/**
 * Checks the shape of a mount's or an embed's language options, at once:
 * `locale` `"auto"` or a tag, `fallbackLocale` a tag, `locales` an array of
 * tags, `messages` an object of locales, each an object of strings,
 * `machineTranslation` one of its three, and only beside an `i18n` that
 * has a translator. Each
 * message's ICU and arguments are checked when it is first shown, where a
 * bad one is warned about once and not used.
 *
 * @throws A `TypeError` naming `fn` and the option.
 */
export function resolveMountLocale(
  options: UiLocaleOptions,
  fn: string,
): MountLocale {
  const tag = (value: string, what: string, or = ""): string => {
    const canonical = canonicalLocale(value);
    if (canonical === undefined) {
      throw new TypeError(
        `${fn}: ${what} must be ${or}a BCP 47 language tag, not ${JSON.stringify(value) ?? String(value)}`,
      );
    }
    return canonical;
  };
  // A served page's config carries its own `i18n` (the server's choice of
  // language), which `mountJobsUi(el, { ...ui.config })` passes on: a field
  // only the page needs, so it is ignored like the others.
  const app = isPageLanguage(options.i18n) ? undefined : options.i18n;
  const internals = app === undefined ? undefined : internalsOf(app);
  if (app !== undefined) {
    if (internals === undefined) {
      throw new TypeError(`${fn}: i18n must be an instance createI18n() made`);
    }
    for (const name of ["locales", "fallbackLocale"] as const) {
      if (options[name] !== undefined) {
        throw new TypeError(
          `${fn}: ${name} comes from i18n: give it to createI18n(), not beside i18n`,
        );
      }
    }
  }
  const machineTranslation = options.machineTranslation ?? "on-demand";
  if (!MACHINE_TRANSLATIONS.includes(machineTranslation)) {
    throw new TypeError(
      `${fn}: machineTranslation must be "on-demand", "ahead" or "off"`,
    );
  }
  if (
    options.machineTranslation !== undefined &&
    internals?.translates !== true
  ) {
    throw new TypeError(
      `${fn}: machineTranslation needs i18n with a translator`,
    );
  }
  const locale =
    options.locale === undefined || options.locale === "auto"
      ? "auto"
      : tag(options.locale, "locale", `"auto" or `);
  const fallbackLocale =
    internals !== undefined
      ? internals.fallbackLocale
      : options.fallbackLocale === undefined
        ? "en"
        : tag(options.fallbackLocale, "fallbackLocale");
  let locales: string[] | undefined =
    internals === undefined ? undefined : [...internals.locales];
  if (options.locales !== undefined) {
    if (!isList(options.locales) || options.locales.length === 0) {
      throw new TypeError(
        `${fn}: locales must be a non-empty array of language tags`,
      );
    }
    locales = [
      ...new Set(options.locales.map((each) => tag(each, "each of locales"))),
    ];
  }
  const messages: Record<string, Readonly<Record<string, string>>> = {};
  const sources: Record<string, MountSourceFunction> = {};
  if (options.messages !== undefined) {
    if (!isRecord(options.messages)) {
      throw new TypeError(
        `${fn}: messages must be an object of locales, each an object of keys`,
      );
    }
    for (const [key, given] of Object.entries(options.messages)) {
      const canonical = tag(
        key,
        `each locale of messages (${JSON.stringify(key)})`,
      );
      if (typeof given === "function") {
        if (internals !== undefined) {
          throw new TypeError(
            `${fn}: messages[${JSON.stringify(key)}] is a function: with i18n, give source functions to createI18n()`,
          );
        }
        sources[canonical] = given;
        continue;
      }
      let entries: object | undefined;
      if (typeof given !== "string") {
        entries = given;
      } else {
        try {
          entries = readObject(JSON.parse(given));
        } catch (error) {
          throw new TypeError(
            `${fn}: messages[${JSON.stringify(key)}] is not JSON: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      if (
        entries === undefined ||
        !isRecord(entries) ||
        !Object.values(entries).every(
          (value) => value === undefined || typeof value === "string",
        )
      ) {
        throw new TypeError(
          `${fn}: messages[${JSON.stringify(key)}] must be an object of strings`,
        );
      }
      const strings: Record<string, string> = { ...messages[canonical] };
      for (const [name, text] of Object.entries(entries)) {
        if (typeof text === "string") strings[name] = text;
      }
      messages[canonical] = strings;
    }
  }
  return {
    locale,
    fallbackLocale,
    locales,
    messages,
    sources,
    i18n: internals === undefined ? undefined : { instance: app!, internals },
    machineTranslation,
  };
}

/**
 * The locales a UI offers: `locales` when given, else the built-in ones,
 * each locale of `messages`, and `locale` when it is a tag, each once.
 */
export function offeredLocales(
  given: readonly string[] | undefined,
  builtIn: readonly string[],
  messages: UiMessages,
  locale: string,
): string[] {
  if (given !== undefined) return [...given];
  return [
    ...new Set([
      ...builtIn,
      ...Object.keys(messages),
      ...(locale === "auto" ? [] : [locale]),
    ]),
  ];
}

/** Whether `value` is an array, its declared type kept (`Array.isArray` would read it as `any[]`). */
function isList<T>(value: T): boolean {
  return Array.isArray(value);
}

/** A parsed JSON value as an object, or `undefined` for any other value. */
function readObject(value: unknown): object | undefined {
  return isRecord(value) ? value : undefined;
}
