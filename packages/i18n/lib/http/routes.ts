/** `i18nRoutes()`: each offered locale's messages, for a browser. */
import type {
  BunRequest,
  BunResponse,
  RouterMiddlewareHandler,
} from "@bunnery/common";
import type { I18n } from "../i18n";
import { canonicalLocale } from "../core/locale";
import { internalsFor } from "./shared";

/** Who the errors are from. */
const FN = "i18nRoutes";

/** One locale's answer: its body, size and strong ETag. */
interface MessagesFile {
  /** The JSON body. */
  readonly body: string;
  /** Its size in bytes. */
  readonly size: number;
  /** Its strong ETag. */
  readonly etag: string;
}

/** Measures a body's bytes. */
const ENCODER = /* @__PURE__ */ new TextEncoder();

/** A file name the routes answer: `<locale>.json`. */
const FILE = /^\/([^/]+)\.json$/;

/** Whether `req`'s `If-None-Match` names `etag` (a weak form included). */
function matches(req: BunRequest, etag: string): boolean {
  const header = req.get("if-none-match");
  if (header === null || header === undefined) return false;
  for (const each of header.split(",")) {
    const tag = each.trim();
    if (tag === "*" || tag.replace(/^W\//, "") === etag) return true;
  }
  return false;
}

/** Answers `status` as a problem, in the form @bunnery/common answers its own. */
function refuse(
  res: BunResponse,
  status: number,
  code: string,
  title: string,
): void {
  res.status(status);
  res.setHeader("Content-Type", "application/problem+json; charset=utf-8");
  res.send(JSON.stringify({ type: "about:blank", title, status, code }));
}

/** The `authorize` option, checked as far as can be at run time: a function. @throws A `TypeError` for anything else. */
function readAuthorize(
  value: unknown,
): ((req: BunRequest) => boolean | Promise<boolean>) | undefined {
  if (value === undefined) return undefined;
  if (!isAuthorize(value)) {
    throw new TypeError(`${FN}: authorize must be a function`);
  }
  return value;
}

/** Whether `value` is a function: what it answers is awaited and read as a yes only when it is `true`-ish, as before. */
function isAuthorize(
  value: unknown,
): value is (req: BunRequest) => boolean | Promise<boolean> {
  return typeof value === "function";
}

/**
 * Serves `<mount>/<locale>.json` for each offered locale: its whole table,
 * the messages of the locale and its less specific tags and fallback
 * (English aside, which a page has from its catalogues), in code, loaded by
 * a source and machine-translated, with a strong ETag, `Cache-Control:
 * no-cache`, `304` and `HEAD`. A page's own instance loads them with a
 * source function, so a translator's key never reaches the page.
 *
 * ```ts
 * app.use("/i18n", i18nRoutes(i18n));
 * ```
 *
 * The first answer for a locale waits for its source functions; the keys it
 * has no translation for are then translated in the background, and a later
 * request (the page revalidates) gets them. Any other path under the mount
 * is passed on (`next()`).
 *
 * @throws A `TypeError` for an `i18n` that `createI18n()` did not make, or
 * an `authorize` that is not a function.
 */
export function i18nRoutes(
  i18n: I18n,
  options: {
    /**
     * Decides whether a request may read the messages: `false` answers
     * `403`. Default: every request may (the messages are what any page
     * shows).
     */
    authorize?: (req: BunRequest) => boolean | Promise<boolean>;
  } = {},
): RouterMiddlewareHandler {
  const internals = internalsFor(i18n, FN);
  const authorize = readAuthorize(options.authorize);
  const offered = new Set(internals.locales);
  const files = new Map<string, MessagesFile>();
  // A changed locale's answer is made again on its next request.
  i18n.subscribe((locale) => files.delete(locale));

  const fileOf = async (locale: string): Promise<MessagesFile> => {
    let file = files.get(locale);
    if (file !== undefined) return file;
    i18n.forLocale(locale);
    await internals.loaded(locale);
    file = files.get(locale);
    if (file !== undefined) return file;
    const table: Record<string, string> = {};
    const chain = internals.chainOf(locale).filter((tag) => tag !== "en");
    for (let at = chain.length - 1; at >= 0; at--) {
      Object.assign(table, internals.messagesOf(chain[at]!));
    }
    const body = JSON.stringify(table);
    const digest = new Bun.CryptoHasher("sha256")
      .update(body)
      .digest("hex")
      .slice(0, 32);
    file = {
      body,
      size: ENCODER.encode(body).byteLength,
      etag: `"${digest}"`,
    };
    files.set(locale, file);
    // What has no translation yet is asked for once per new answer, not per request.
    i18n.ready(locale).catch(() => {});
    return file;
  };

  return async (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      next();
      return;
    }
    const match = FILE.exec(req.path.slice(req.baseUrl.length));
    const locale = match === null ? undefined : canonicalLocale(match[1]!);
    if (locale === undefined || !offered.has(locale)) {
      next();
      return;
    }
    if (authorize !== undefined && !(await authorize(req))) {
      refuse(res, 403, "FORBIDDEN", "Forbidden");
      return;
    }
    const file = await fileOf(locale);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("ETag", file.etag);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Language", locale);
    if (matches(req, file.etag)) {
      res.status(304);
      void res.end();
      return;
    }
    res.status(200);
    if (req.method === "HEAD") {
      res.setHeader("Content-Length", String(file.size));
      void res.end();
      return;
    }
    res.send(file.body);
  };
}
