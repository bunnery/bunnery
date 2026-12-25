/** `translateProblems()`: error answers in the reader's language, by their code. */
import type {
  BunResponseTransform,
  RouterMiddlewareHandler,
} from "@bunnery/common";
import type { EnglishEntry } from "../core/define";
import type { I18n } from "../i18n";
import type { I18nRequest } from "./middleware";
import { internalsFor } from "./shared";

/** Who the errors are from. */
const FN = "translateProblems";

/** The suffix of a key holding a code's `detail`. */
const DETAIL = "_detail";

/** The largest answer read, in bytes: a problem is small, and a larger body is left as it is. */
const MAX_BODY = 64 * 1024;

/** A code's messages. */
interface CodeText {
  /** Its `title` (or `error`). */
  title?: EnglishEntry;
  /** Its `detail`. */
  detail?: EnglishEntry;
}

/** Text of a buffered body, or `undefined` for one that is not text or bytes, or is too large. */
function textOf(body: unknown): string | undefined {
  if (typeof body === "string") {
    return body.length > MAX_BODY ? undefined : body;
  }
  if (ArrayBuffer.isView(body)) {
    return body.byteLength > MAX_BODY
      ? undefined
      : new TextDecoder().decode(
          new Uint8Array(body.buffer, body.byteOffset, body.byteLength),
        );
  }
  if (body instanceof ArrayBuffer) {
    return body.byteLength > MAX_BODY
      ? undefined
      : new TextDecoder().decode(body);
  }
  return undefined;
}

/**
 * Translates the error answers whose `code` a catalogue has. On an answer
 * of status 400 or more whose type is JSON (`application/json`,
 * `application/problem+json`) and whose body has a `code` naming a key of
 * `catalogue`, the key's text replaces `title` (or, without a `title`, a
 * string `error`), and the key `<code>_detail`'s replaces `detail`; `code`
 * is kept as it is, so a client still acts on it. The answer's own
 * members are the messages' arguments:
 *
 * ```ts
 * const PROBLEMS = defineMessages("problems", {
 *   NOT_FOUND: "Not found",
 *   NOT_FOUND_detail: "Nothing is at {instance}",
 * });
 * app.use(i18nMiddleware(i18n));
 * app.use(translateProblems(i18n, PROBLEMS));
 * ```
 *
 * The language is the request's (`req.locale`, after {@link
 * i18nMiddleware}), else the one its `Accept-Language` header asks for. A
 * translated answer carries `Content-Language`, except one the adapter's
 * own error handling builds, whose body is read after its headers are
 * sent. Any other answer is left untouched: one without a known code, a
 * success, a stream, a body over 64 KB. Register it after middleware that
 * encrypts or signs bodies, and it runs before compression.
 *
 * @throws A `TypeError` for an `i18n` that `createI18n()` did not make, or
 * a `catalogue` that is not one of the instance's catalogues.
 */
export function translateProblems(
  i18n: I18n,
  catalogue: {
    /** The catalogue's namespace. */
    readonly namespace: string;
    /** Its English, by key: a code, or `<code>_detail`. */
    readonly messages: Readonly<Record<string, string>>;
  },
): RouterMiddlewareHandler {
  const internals = internalsFor(i18n, FN);
  const namespace: unknown = (catalogue as { namespace?: unknown } | null)
    ?.namespace;
  const messages: unknown = (catalogue as { messages?: unknown } | null)
    ?.messages;
  if (
    typeof namespace !== "string" ||
    typeof messages !== "object" ||
    messages === null
  ) {
    throw new TypeError(`${FN}: catalogue must be one defineMessages() made`);
  }
  const codes = new Map<string, CodeText>();
  for (const [key, message] of Object.entries(
    messages as Record<string, string>,
  )) {
    const full = `${namespace}.${key}`;
    if (internals.english.get(full) !== message) {
      throw new TypeError(
        `${FN}: the catalogue "${namespace}" is not one of the instance's catalogues`,
      );
    }
    const entry: EnglishEntry = { key: full, message };
    const detail = key.endsWith(DETAIL);
    const code = detail ? key.slice(0, -DETAIL.length) : key;
    const text = codes.get(code) ?? {};
    if (detail) text.detail = entry;
    else text.title = entry;
    codes.set(code, text);
  }

  /** The body translated into `locale`, or `undefined` when nothing in it is known. */
  const translated = (source: string, locale: string): string | undefined => {
    let body: unknown;
    try {
      body = JSON.parse(source);
    } catch {
      return undefined;
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return undefined;
    }
    const problem = body as Record<string, unknown>;
    const code = problem.code;
    const text = typeof code === "string" ? codes.get(code) : undefined;
    if (text === undefined) return undefined;
    const t = i18n.forLocale(locale).t;
    // The answer's members are the arguments, read before any is replaced.
    const args = { ...problem };
    let changed = false;
    if (text.title !== undefined) {
      if (typeof problem.title === "string") {
        problem.title = t(text.title.key, args);
        changed = true;
      } else if (typeof problem.error === "string") {
        problem.error = t(text.title.key, args);
        changed = true;
      }
    }
    if (text.detail !== undefined && typeof problem.detail === "string") {
      problem.detail = t(text.detail.key, args);
      changed = true;
    }
    return changed ? JSON.stringify(problem) : undefined;
  };

  /** A copy of `response`'s headers without those a new body makes wrong. */
  const headersOf = (response: Response, locale?: string): Headers => {
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    headers.delete("etag");
    if (locale !== undefined) headers.set("Content-Language", locale);
    return headers;
  };

  const transform: BunResponseTransform = {
    transform: (response, { res, body }) => {
      if (response.status < 400 || response.body === null) return response;
      const type = response.headers.get("content-type");
      if (type === null || !type.includes("json")) return response;
      const req = res.req as unknown as Partial<I18nRequest>;
      const locale =
        typeof req.locale === "string"
          ? req.locale
          : i18n.negotiate(res.req.get("accept-language"));
      if (body !== undefined) {
        const source = textOf(body);
        const out =
          source === undefined ? undefined : translated(source, locale);
        if (out === undefined) return response;
        response.body.cancel().catch(() => {});
        return new Response(out, {
          status: response.status,
          statusText: response.statusText,
          headers: headersOf(response, locale),
        });
      }
      // An error answer an earlier transform replaced, whose text the
      // adapter no longer holds: read as it streams, after the headers go.
      const length = Number(response.headers.get("content-length") ?? 0);
      if (length > MAX_BODY) return response;
      const original = response;
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          try {
            const source = await original.text();
            const out =
              source.length > MAX_BODY ? undefined : translated(source, locale);
            controller.enqueue(new TextEncoder().encode(out ?? source));
            controller.close();
          } catch (error) {
            controller.error(error);
          }
        },
      });
      return new Response(stream, {
        status: response.status,
        statusText: response.statusText,
        headers: headersOf(response),
      });
    },
  };

  return (_req, res, next) => {
    res.addResponseTransform(transform, { first: true, errors: true });
    next();
  };
}
