/**
 * A served page's language, chosen per request: the `Accept-Language`
 * negotiation (when the UI's `locale` is `"auto"`), the page's config for
 * the language chosen (the host's messages for that language's chain
 * inline, the others fetched on a switch), and the route serving those
 * others, `<basePath>/i18n/<locale>.json`. Everything a request needs is
 * prepared at setup: the offered set, and each language's page config once,
 * on first use. With a source (an app's `i18n`, or the instance made for
 * source functions), a language's messages also come from it: what its
 * sources loaded and its machine translations of the UI's keys, the page's
 * own `messages` over them. A language waits for its first load once, and
 * the prepared pages are made again whenever the source's messages change.
 * What is machine-translated follows the UI's `machineTranslation`: with
 * `"ahead"` every key a language lacks once it is first prepared, with
 * `"on-demand"` only the keys a page reports it shows without a text
 * (`POST <basePath>/i18n/<locale>/wanted`, {@link sendWanted}), with
 * `"off"` none.
 */
import type { BunRequest, BunResponse } from "@bunnery/common";
import { parseJson } from "@bunnery/common";
import type { UiI18nConfig } from "./browser/i18n/types";
import type { UiLanguageSource } from "./options";
import { internalsOf } from "@bunnery/i18n/lib/internals";
import {
  canonicalLocale,
  localeChain,
  localeDirection,
  lookupLocale,
  parseAcceptLanguage,
  truncations,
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
  /**
   * Readies an offered `locale` before {@link configFor} or
   * {@link messagesFile}: with a source, its first request waits for the
   * source's loads (bounded by its timeout), and the UI's keys it lacks are
   * asked to be machine-translated. Resolves at once otherwise.
   */
  readonly prepare: (locale: string) => Promise<void> | undefined;
  /** How many times the source's messages changed: a page prepared at another count is stale. */
  readonly generation: () => number;
  /** Whether a page may report the keys it lacks ({@link wanted}): a source that translates, and `machineTranslation` other than `"off"`. */
  readonly translatesOnRequest: boolean;
  /** Whether `key` is one of the UI's keys. */
  readonly knows: (key: string) => boolean;
  /**
   * Asks for the machine translation of each of `keys` (the UI's own) the
   * offered `locale` lacks, once each across every caller, and resolves
   * with what `locale` has for them once they arrived, or once the
   * translator's time for one call (`limits.timeoutMs`) has passed: by key,
   * only those with a text.
   */
  readonly wanted: (
    locale: string,
    keys: readonly string[],
  ) => Promise<Record<string, string>>;
}

/** Prepares {@link UiLanguage} for a UI's resolved `i18n`, and its source when it has one. */
export function createUiLanguage(
  i18n: UiI18nConfig,
  source?: UiLanguageSource,
): UiLanguage {
  const offered = new Set(i18n.locales);
  const negotiates = i18n.option === "auto" && offered.size > 1;
  const configs = new Map<string, UiI18nConfig>();
  const files = new Map<string, MessagesFile>();
  const internals = source === undefined ? undefined : internalsOf(source.i18n);
  let changes = 0;
  /** The locales whose first load has been waited for. */
  const loaded = new Set<string>();
  /** The locales whose missing keys have been asked for, since the last change. */
  const asked = new Set<string>();
  source?.i18n.subscribe(() => {
    changes += 1;
    configs.clear();
    files.clear();
    asked.clear();
  });

  /** The host's messages of one tag: the source's for the UI's keys, then the page's own over them. */
  const hostMessages = (
    tag: string,
  ): UiI18nConfig["messages"][string] | undefined => {
    const own = i18n.messages[tag];
    if (internals === undefined) return own;
    const theirs = internals.messagesOf(tag);
    const out: Record<string, string> = {};
    let count = 0;
    for (const key of source!.english.keys()) {
      const value = theirs[key];
      if (value !== undefined) {
        out[key] = value;
        count += 1;
      }
    }
    if (count === 0) return own;
    return own === undefined ? out : { ...out, ...own };
  };

  /** Whether a built-in translation of the UI has every key of `locale` (its own tag or a less specific one). */
  const builtInCovers = (own: readonly string[]): boolean =>
    own.some((tag) => source!.builtIn.includes(tag));

  /** Asks for the machine translation of `key` in `locale` unless the page's own messages have it; the request's promise, if one was made. */
  const askOne = (
    locale: string,
    own: readonly string[],
    key: string,
    english: string,
  ): Promise<void> | undefined => {
    for (const tag of own) {
      if (i18n.messages[tag]?.[key] !== undefined) return undefined;
    }
    return internals!.ask(locale, key, english);
  };

  /** Asks for the machine translation of each of the UI's keys `locale` lacks, unless a built-in translation has them all. */
  const askMissing = (locale: string): void => {
    const own = truncations(locale);
    if (builtInCovers(own)) return;
    for (const [key, english] of source!.english) {
      void askOne(locale, own, key, english);
    }
  };

  const mode = source?.machineTranslation ?? "off";
  const translates = internals?.translates === true;

  const prepare = (locale: string): Promise<void> | undefined => {
    if (internals === undefined) return undefined;
    const tag = canonicalLocale(locale);
    if (tag === undefined || !offered.has(tag)) return undefined;
    // Starts the loads a stale copy needs, and makes the instance tell
    // this language's changes.
    source!.i18n.forLocale(tag);
    if (loaded.has(tag)) return undefined;
    return internals.loaded(tag).then(() => {
      loaded.add(tag);
      // Asked once the first load settled: the instance asks nothing for a
      // locale still loading, since the load may bring the text.
      if (mode === "ahead" && !asked.has(tag)) {
        asked.add(tag);
        askMissing(tag);
      }
    });
  };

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
        const given = hostMessages(tag);
        if (given !== undefined) inline[tag] = given;
      }
      // One shape for every locale's config: each field named.
      config = {
        option: i18n.option,
        locale,
        dir: localeDirection(locale),
        fallbackLocale: i18n.fallbackLocale,
        locales: i18n.locales,
        messages: inline,
        messagesPath: i18n.messagesPath,
        onDemand: i18n.onDemand ?? null,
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
      const body = JSON.stringify(hostMessages(tag) ?? {});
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

  const wanted = async (
    locale: string,
    keys: readonly string[],
  ): Promise<Record<string, string>> => {
    const tag = canonicalLocale(locale)!;
    const preparing = prepare(tag);
    if (preparing !== undefined) await preparing;
    const own = truncations(tag);
    const asks: Promise<void>[] = [];
    if (!builtInCovers(own)) {
      for (const key of keys) {
        const english = source!.english.get(key);
        if (english === undefined) continue;
        const asking = askOne(tag, own, key, english);
        if (asking !== undefined) asks.push(asking);
      }
    }
    if (asks.length > 0) {
      await settledWithin(Promise.all(asks), internals!.translateTimeoutMs);
    }
    // What the locale itself has for them now: the page's own messages,
    // then what the source loaded or the translator made.
    const layers = own.map((each) => ({
      mine: i18n.messages[each],
      theirs: internals!.messagesOf(each),
    }));
    const out: Record<string, string> = {};
    for (const key of keys) {
      for (const layer of layers) {
        const value = layer.mine?.[key] ?? layer.theirs[key];
        if (value !== undefined) {
          out[key] = value;
          break;
        }
      }
    }
    return out;
  };

  return {
    negotiates,
    localeOf,
    configFor,
    messagesFile,
    prepare,
    generation: () => changes,
    translatesOnRequest: translates && mode !== "off",
    knows: (key) => source?.english.has(key) === true,
    wanted,
  };
}

/** Resolves once `work` settles or `ms` milliseconds pass, whichever is first; never rejects. */
function settledWithin<T>(work: Promise<T>, ms: number): Promise<void> {
  return new Promise<void>((done) => {
    const timer = setTimeout(done, ms);
    timer.unref();
    const finish = (): void => {
      clearTimeout(timer);
      done();
    };
    work.then(finish, finish);
  });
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

/** The most keys one `POST <basePath>/i18n/<locale>/wanted` may name. */
export const MAX_WANTED_KEYS = 500;

/** The largest body that route reads, in bytes: 500 keys of about 128 characters. */
export const MAX_WANTED_BODY_BYTES = 64 * 1024;

/** Sends one of the UI's problems: `(status, code, title, detail)`. */
type WantedProblem = (
  status: number,
  code: string,
  title: string,
  detail: string,
) => void;

/** The media type of a `Content-Type` value, lower case, without parameters. */
function mediaType(value: string | null): string {
  return (value ?? "").split(";", 1)[0]!.trim().toLowerCase();
}

/**
 * The keys a page's body names, read as JSON `{ keys: string[] }`: `over`
 * when it declares or holds more than {@link MAX_WANTED_BODY_BYTES}, and
 * `keys` `undefined` when it is not JSON of that shape (or is over).
 */
async function readWantedBody(
  req: BunRequest,
): Promise<{ over: boolean; keys: string[] | undefined }> {
  const declared = Number(req.get("content-length") ?? Number.NaN);
  if (Number.isFinite(declared) && declared > MAX_WANTED_BODY_BYTES) {
    return { over: true, keys: undefined };
  }
  if (!req.isBodyParsed) {
    try {
      await req.parseBody();
    } catch {
      return { over: false, keys: undefined };
    }
  }
  const raw = req.buffer;
  if (raw !== undefined && raw.length > MAX_WANTED_BODY_BYTES) {
    return { over: true, keys: undefined };
  }
  if (req.body !== undefined) {
    return { over: false, keys: readWantedKeys(req.body) };
  }
  if (raw === undefined) return { over: false, keys: undefined };
  try {
    return { over: false, keys: readWantedKeys(parseJson(raw.toString())) };
  } catch {
    return { over: false, keys: undefined };
  }
}

/** The `keys` of a body `{ keys: string[] }`, or `undefined` for any other value. */
function readWantedKeys(body: unknown): string[] | undefined {
  if (
    typeof body !== "object" ||
    body === null ||
    Array.isArray(body) ||
    !("keys" in body)
  ) {
    return undefined;
  }
  const { keys } = body;
  return Array.isArray(keys) &&
    keys.every((key): key is string => typeof key === "string")
    ? keys
    : undefined;
}

/**
 * Answers `POST <basePath>/i18n/<locale>/wanted`, a page reporting the keys
 * its screens show with no text in `locale`: `{ keys: string[] }`, at most
 * {@link MAX_WANTED_KEYS} of the UI's own keys. The translator is asked
 * for those the locale lacks, once each across every page, and the answer
 * is `200 { messages }` with what has arrived once they did, or once the
 * translator's time for one call has passed. Refused: an unknown language,
 * or a UI that does not translate on request (`machineTranslation: "off"`,
 * or no translator), with 404; a cross-site request, or one without the
 * UI's CSRF header, with 403; a body that is not JSON with 415; one that is
 * not `{ keys }` of the UI's keys, has too many, or is over
 * {@link MAX_WANTED_BODY_BYTES}, with 400.
 */
export async function sendWanted(
  language: UiLanguage,
  req: BunRequest,
  res: BunResponse,
  locale: string,
  csrfHeader: string | null,
  problem: WantedProblem,
): Promise<void> {
  const tag = canonicalLocale(locale);
  if (
    !language.translatesOnRequest ||
    tag === undefined ||
    language.messagesFile(tag) === undefined
  ) {
    problem(404, "NOT_FOUND", "Not found", `No messages ${req.path}`);
    return;
  }
  if (req.get("sec-fetch-site")?.toLowerCase() === "cross-site") {
    problem(
      403,
      "CSRF_REJECTED",
      "Cross-site request rejected",
      "Cross-site requests may not ask for translations",
    );
    return;
  }
  if (csrfHeader !== null && !req.get(csrfHeader)) {
    problem(
      403,
      "CSRF_REJECTED",
      "Cross-site request rejected",
      `The ${csrfHeader} header is required`,
    );
    return;
  }
  if (mediaType(req.get("content-type")) !== "application/json") {
    problem(
      415,
      "UNSUPPORTED_MEDIA_TYPE",
      "Unsupported media type",
      "The body must be application/json",
    );
    return;
  }
  const read = await readWantedBody(req);
  if (read.over) {
    problem(
      400,
      "BAD_REQUEST",
      "Bad request",
      `The body is over ${MAX_WANTED_BODY_BYTES} bytes`,
    );
    return;
  }
  const { keys } = read;
  if (keys === undefined) {
    problem(
      400,
      "BAD_REQUEST",
      "Bad request",
      'The body must be { "keys": [...] }, an array of the UI\'s message keys',
    );
    return;
  }
  if (keys.length > MAX_WANTED_KEYS) {
    problem(
      400,
      "BAD_REQUEST",
      "Bad request",
      `At most ${MAX_WANTED_KEYS} keys at a time, not ${keys.length}`,
    );
    return;
  }
  for (const key of keys) {
    if (!language.knows(key)) {
      problem(
        400,
        "BAD_REQUEST",
        "Bad request",
        `${JSON.stringify(key)} is not one of the UI's message keys`,
      );
      return;
    }
  }
  const messages = await language.wanted(tag, [...new Set(keys)]);
  res.status(200);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.send(JSON.stringify({ messages }));
}
