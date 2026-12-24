/**
 * A served page's language, chosen per request: the `Accept-Language`
 * negotiation (when the UI's `locale` is `"auto"`), the page's config for
 * the language chosen (the host's messages for that language's chain
 * inline, the others fetched on a switch), and the route serving those
 * others, `<basePath>/i18n/<locale>.json`. Everything a request needs is
 * prepared at setup: the offered set, and each language's page config once,
 * on first use.
 */
import type { BunRequest, BunResponse } from "@bunnery/common";
import type { UiI18nConfig } from "./browser/i18n/types";
import {
  canonicalLocale,
  localeChain,
  localeDirection,
  lookupLocale,
  parseAcceptLanguage,
} from "./browser/i18n/locale";

/** One language's messages as the route answers them: the body and its strong ETag. */
interface MessagesFile {
  /** The JSON text. */
  readonly body: string;
  /** Its length in bytes. */
  readonly size: number;
  /** Its strong ETag, from a digest of the body. */
  readonly etag: string;
}

/** A UI's language for each request, prepared once from its config's `i18n`. */
export interface UiLanguage {
  /** Whether the answer depends on `Accept-Language`: `locale` is `"auto"` and more than one language is offered. */
  readonly negotiates: boolean;
  /** The language `req` is answered in: the option's, or `Accept-Language`'s among the offered, or the config's start. */
  readonly localeOf: (req: BunRequest) => string;
  /** The page's `i18n` for `locale`: its direction, and the host's messages for its chain (and English's) inline. */
  readonly configFor: (locale: string) => UiI18nConfig;
  /** One language's host messages, `undefined` for a language not offered. */
  readonly messagesFile: (locale: string) => MessagesFile | undefined;
}

/** Prepares {@link UiLanguage} for a UI's resolved `i18n`. */
export function createUiLanguage(i18n: UiI18nConfig): UiLanguage {
  const offered = new Set(i18n.locales);
  const negotiates = i18n.option === "auto" && offered.size > 1;
  const configs = new Map<string, UiI18nConfig>();
  const files = new Map<string, MessagesFile>();

  const localeOf = (req: BunRequest): string => {
    if (!negotiates) return i18n.locale;
    const header = req.get("accept-language");
    if (header === null || header === "") return i18n.locale;
    return lookupLocale(parseAcceptLanguage(header), offered) ?? i18n.locale;
  };

  const configFor = (locale: string): UiI18nConfig => {
    let config = configs.get(locale);
    if (config === undefined) {
      const inline: Record<string, UiI18nConfig["messages"][string]> = {};
      for (const tag of [...localeChain(locale, i18n.fallbackLocale), "en"]) {
        const given = i18n.messages[tag];
        if (given !== undefined) inline[tag] = given;
      }
      config = {
        ...i18n,
        locale,
        dir: localeDirection(locale),
        messages: inline,
      };
      configs.set(locale, config);
    }
    return config;
  };

  const messagesFile = (locale: string): MessagesFile | undefined => {
    const tag = canonicalLocale(locale);
    if (tag === undefined || !offered.has(tag)) return undefined;
    let file = files.get(tag);
    if (file === undefined) {
      const body = JSON.stringify(i18n.messages[tag] ?? {});
      const digest = new Bun.CryptoHasher("sha256")
        .update(body)
        .digest("hex")
        .slice(0, 32);
      file = {
        body,
        size: new TextEncoder().encode(body).byteLength,
        etag: `"${digest}"`,
      };
      files.set(tag, file);
    }
    return file;
  };

  return { negotiates, localeOf, configFor, messagesFile };
}

/** Whether `req`'s `If-None-Match` names `etag` (a weak form included). */
function matches(req: BunRequest, etag: string): boolean {
  const header = req.get("if-none-match");
  return (
    header !== null &&
    header.split(",").some((tag) => {
      const trimmed = tag.trim();
      return trimmed === "*" || trimmed.replace(/^W\//, "") === etag;
    })
  );
}

/**
 * Answers `GET`/`HEAD <basePath>/i18n/<locale>.json`: a host's messages for
 * one offered language (`{}` when the host gave none, so a page switching to
 * a built-in language costs one small answer), revalidated with a strong
 * ETag. Returns `false`, sending nothing, for a name that is not an offered
 * language's.
 */
export function sendMessagesFile(
  language: UiLanguage,
  req: BunRequest,
  res: BunResponse,
  name: string,
): boolean {
  const match = /^(.+)\.json$/.exec(name);
  const file = match === null ? undefined : language.messagesFile(match[1]!);
  if (file === undefined) return false;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("ETag", file.etag);
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (matches(req, file.etag)) {
    res.status(304);
    void res.end();
    return true;
  }
  res.status(200);
  if (req.method === "HEAD") {
    res.setHeader("Content-Length", String(file.size));
    void res.end();
    return true;
  }
  res.send(file.body);
  return true;
}
