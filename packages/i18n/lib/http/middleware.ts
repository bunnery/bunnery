/** `i18nMiddleware()`: the reader's language on every request. */
import type { BunRequest, RouterMiddlewareHandler } from "@bunnery/common";
import type { I18n } from "../i18n";
import type { LocaleText } from "../text";
import { internalsFor } from "./shared";

/**
 * A request as {@link i18nMiddleware} leaves it: name it as a handler's
 * request. Its members are optional, as the router cannot know that the
 * middleware ran: they are `undefined` until it has.
 *
 * ```ts
 * app.get("/basket", (req: I18nRequest, res) => res.send(req.t!(CHECKOUT.items, { count: 2 })));
 * ```
 */
export type I18nRequest = BunRequest & {
  /** The locale the request is answered in: an offered one, canonical (`"pt-BR"`); `undefined` until {@link i18nMiddleware} has run. */
  locale?: string;
  /** Its messages' text: {@link LocaleText.t}, bound, so it can be passed around; `undefined` until {@link i18nMiddleware} has run. */
  t?: LocaleText["t"];
  /** Its whole {@link LocaleText}: `t`, `rich`, `format`, `locale` and `dir`; `undefined` until {@link i18nMiddleware} has run. */
  text?: LocaleText;
};

declare module "@bunnery/common" {
  /** What {@link i18nMiddleware} puts on `res.locals`, for views. */
  interface BunLocals {
    /** The locale the response is in; `undefined` until {@link i18nMiddleware} has run. */
    locale?: string;
    /** Its messages' text, bound; `undefined` until {@link i18nMiddleware} has run. */
    t?: LocaleText["t"];
  }
}

/** Who the errors are from. */
const FN = "i18nMiddleware";

/** The `cookie` option, checked. @throws A `TypeError` when it is given and is not a non-empty string. */
function readCookieName(value: unknown): string | undefined {
  if (value !== undefined && (typeof value !== "string" || value === "")) {
    throw new TypeError(`${FN}: cookie must be a non-empty string`);
  }
  return value;
}

/**
 * Chooses each request's language and puts its text on the request:
 * `req.locale`, `req.t` and `req.text`, and `res.locals.locale` and
 * `res.locals.t` for a view's template. The language is the stored choice
 * in `options.cookie` when it names an offered locale, else the first
 * offered one the `Accept-Language` header asks for, else the fallback.
 * When more than one locale is offered, the answer varies by
 * `Accept-Language` (and `Cookie`, with `options.cookie`); every answer
 * carries `Content-Language`.
 *
 * Per request it reads one header (and the cookie), whose answer the
 * instance remembers, and reuses the locale's text: nothing is made per
 * request but the two `res.locals` members.
 *
 * @throws A `TypeError` for an `i18n` that `createI18n()` did not make, or
 * a `cookie` that is not a non-empty string.
 */
export function i18nMiddleware(
  i18n: I18n,
  options: {
    /** The cookie holding the reader's stored choice of language (`"lang"`). Default: none, so only the header decides. */
    cookie?: string;
  } = {},
): RouterMiddlewareHandler {
  const internals = internalsFor(i18n, FN);
  const cookie = readCookieName(options.cookie);
  const vary =
    internals.locales.length < 2
      ? undefined
      : cookie === undefined
        ? ["Accept-Language"]
        : ["Accept-Language", "Cookie"];
  // Reused: negotiate() reads it synchronously, so no object per request.
  const ask: { stored: string | null } = { stored: null };
  // Typed as the request it leaves: every member it adds is optional, so
  // any request is one.
  const handler = (
    req: I18nRequest,
    res: Parameters<RouterMiddlewareHandler>[1],
    next: Parameters<RouterMiddlewareHandler>[2],
  ): void => {
    const header = req.get("accept-language");
    let locale: string;
    if (cookie === undefined) {
      locale = i18n.negotiate(header);
    } else {
      const stored = req.cookies?.[cookie];
      ask.stored = typeof stored === "string" ? stored : null;
      locale = i18n.negotiate(header, ask);
    }
    const text = i18n.forLocale(locale);
    req.locale = locale;
    req.t = text.t;
    req.text = text;
    const locals = res.locals;
    locals.locale = locale;
    locals.t = text.t;
    res.setHeader("Content-Language", locale);
    if (vary !== undefined) res.vary(vary);
    next();
  };
  return handler;
}
