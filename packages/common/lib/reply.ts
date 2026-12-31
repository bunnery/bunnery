/**
 * `reply(status, body)`: the answer a `returns()` handler gives with its own
 * status, so a handler with several outcomes says which status each one is,
 * and its route's types list every status and body.
 *
 * ```ts
 * app.get("/users/:id", returns(async (req) => {
 *   const user = await db.user(req.params.id);
 *   if (!user) return reply(404, { code: "NOT_FOUND" });
 *   return user; // a plain value is the 200
 * }));
 * ```
 */

import type { Unchecked } from "./utils/unchecked";

/** The lowest status a response can have. */
const MIN_STATUS = 100;
/** The highest status a response can have. */
const MAX_STATUS = 599;

/**
 * A body `reply()` infers: its readonly marks removed, through objects and
 * arrays, so a literal written in the call reads as a plain type
 * (`{ code: "NOT_FOUND" }`, not `{ readonly code: "NOT_FOUND" }`). Built-in
 * objects and functions are kept as they are.
 *
 * @internal
 */
export type ReplyBody<B> = B extends
  | Date
  | RegExp
  | Blob
  | ArrayBuffer
  | ArrayBufferView
  | ReadableStream
  | ((...args: never[]) => unknown)
  ? B
  : B extends object
    ? { -readonly [K in keyof B]: ReplyBody<B[K]> }
    : B;

/** The statuses HTTP defines without a body. */
type BodilessStatus = 204 | 205 | 304;

/** Whether `S` is a status HTTP defines without a body: `204`, `205`, `304` or a `1xx`. */
type IsBodiless<S> = number extends S
  ? false
  : S extends BodilessStatus
    ? true
    : `${S & number}` extends `1${string}`
      ? true
      : false;

/**
 * A header value `reply()` takes in its `headers` option: a string, or a
 * list of them for a header sent several times.
 */
type ReplyHeaderValue = string | readonly string[];

/**
 * The options of {@link reply}: the rest of the response besides its status
 * and body.
 */
export interface ReplyOptions {
  /**
   * The media type to send the body as (`res.type()`): `"text/csv"`, or an
   * extension such as `"csv"`. Default: the type a returned value gets (JSON
   * for an object, `text/plain` for a string). With a `returns()` table it
   * must be a media type the status declares, and the body that media
   * type's.
   */
  readonly type?: string;
  /**
   * Response headers to set (`res.set()`), by name, in any letter case.
   * Default: none. With a `returns()` table they are held to the status's
   * declared headers: each required one given, none it does not declare.
   */
  readonly headers?: Readonly<Record<string, ReplyHeaderValue>>;
  /**
   * The name of the `variants()` variant the response is (`res.variant()`).
   * Default: none, so the variant is the one the declaration selects. With a
   * `returns()` table the body must be that variant's.
   */
  readonly variant?: string;
}

/** A headers object with its names lower-cased and its readonly marks removed. */
type LowerHeaders<H> = {
  -readonly [
    K in keyof H as Lowercase<K & string>
  ]: H[K] extends readonly (infer E)[] ? E[] : H[K];
};

/** The headers type a {@link Reply} records for options `O`; `undefined` for none. */
type HeadersOption<O> = O extends { readonly headers: infer X extends object }
  ? LowerHeaders<X>
  : undefined;

/** The media type a {@link Reply} records for options `O`; `undefined` for none. */
type TypeOption<O> = O extends { readonly type: infer X extends string }
  ? X
  : undefined;

/** The variant a {@link Reply} records for options `O`; `undefined` for none. */
type VariantOption<O> = O extends { readonly variant: infer X extends string }
  ? X
  : undefined;

/**
 * What `reply()` returns: a status, a body and the rest of the response
 * (headers, a media type, a variant's name), frozen. A `returns()` handler
 * returns one to answer with that status; the router sets the status, then
 * the headers, the media type and the variant, then sends the body as it
 * sends any returned value (an object or an array as JSON, a string as
 * text, bytes as they are), or no body at all for `undefined` or `null`.
 *
 * A class, so the router tells one apart with `instanceof`, a test can check
 * a handler's result the same way, and an object of the same shape (a
 * user's own `{ status, body }`) is never taken for one: that is sent as
 * JSON like any object. Build one with {@link reply}.
 *
 * @typeParam S The status, a number literal.
 * @typeParam B The body's type; `undefined` for none.
 * @typeParam H The headers' type, by lower-case name; `undefined` for none.
 * @typeParam T The media type given; `undefined` for none.
 * @typeParam V The variant's name given; `undefined` for none.
 */
export class Reply<
  const S extends number = number,
  B = undefined,
  H = undefined,
  T extends string | undefined = undefined,
  V extends string | undefined = undefined,
> {
  /** Makes the class nominal in the types: a plain object of the same shape is not a `Reply`. */
  declare private readonly __reply: true;
  /** The status the reply answers with, an integer from 100 to 599. */
  readonly status: S;
  /** The body sent with it; `undefined` (or `null`) for none. */
  readonly body: B;
  /** The headers set before the body, by lower-case name (frozen); `undefined` for none. */
  readonly headers: H;
  /** The media type the body is sent as; `undefined` for the default. */
  readonly type: T;
  /** The name of the `variants()` variant the response is; `undefined` for none. */
  readonly variant: V;

  /**
   * @param status  The status, an integer from 100 to 599.
   * @param body    The body, `undefined` for none.
   * @param options The headers, media type and variant, as {@link reply} takes them.
   * @throws RangeError when `status` is not an integer from 100 to 599.
   * @throws TypeError when `options` is not an object of those options.
   */
  constructor(status: S, body: B, options?: ReplyOptions) {
    if (
      typeof status !== "number" ||
      !Number.isInteger(status) ||
      status < MIN_STATUS ||
      status > MAX_STATUS
    ) {
      throw new RangeError(
        `reply(): the status must be an integer from ${MIN_STATUS} to ${MAX_STATUS}, got ${String(status)}`,
      );
    }
    this.status = status;
    this.body = body;
    const read = readOptions(options);
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a reply's headers, media type and variant as reply()'s signature typed them from its options: the constructor checked and copied them, the names lower-cased as LowerHeaders says
    this.headers = read.headers as H;
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a reply's headers, media type and variant as reply()'s signature typed them from its options: the constructor checked and copied them, the names lower-cased as LowerHeaders says
    this.type = read.type as T;
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a reply's headers, media type and variant as reply()'s signature typed them from its options: the constructor checked and copied them, the names lower-cased as LowerHeaders says
    this.variant = read.variant as V;
    Object.freeze(this);
  }
}

/** {@link ReplyOptions} as checked, the headers' names lower-cased. */
interface ReadOptions {
  /** The headers, frozen; `undefined` for none. */
  readonly headers: Readonly<Record<string, ReplyHeaderValue>> | undefined;
  /** The media type; `undefined` for none. */
  readonly type: string | undefined;
  /** The variant's name; `undefined` for none. */
  readonly variant: string | undefined;
}

/** Whether `value` is a plain object (`{}` or `Object.create(null)`). */
function isPlainRecord(value: unknown): value is Record<string, Unchecked> {
  if (typeof value !== "object" || value === null) return false;
  const proto = Reflect.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Whether `value` is a header value `reply()` takes. */
function isHeaderValue(value: unknown): value is ReplyHeaderValue {
  return (
    typeof value === "string" ||
    (Array.isArray(value) && value.every((item) => typeof item === "string"))
  );
}

/** Whether a checked header value is a list. */
function isHeaderList(value: ReplyHeaderValue): value is readonly string[] {
  return Array.isArray(value);
}

/** `value` when it is `undefined` or a non-empty string; otherwise throws `message`. */
function readNonEmpty(value: unknown, message: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value === "") throw new TypeError(message);
  return value;
}

/** Checks `reply()`'s options and copies them. */
function readOptions(options: unknown): ReadOptions {
  if (options === undefined) {
    return { headers: undefined, type: undefined, variant: undefined };
  }
  if (!isPlainRecord(options)) {
    throw new TypeError("reply(): the options must be an object");
  }
  const { headers } = options;
  const type = readNonEmpty(
    options.type,
    "reply(): options.type must be a non-empty string",
  );
  const variant = readNonEmpty(
    options.variant,
    "reply(): options.variant must be a non-empty string",
  );
  let copied: Record<string, ReplyHeaderValue> | undefined;
  if (headers !== undefined) {
    if (!isPlainRecord(headers)) {
      throw new TypeError(
        "reply(): options.headers must be an object of header names to strings",
      );
    }
    copied = {};
    for (const [name, value] of Object.entries(headers)) {
      if (!isHeaderValue(value)) {
        throw new TypeError(
          `reply(): options.headers["${name}"] must be a string or an array of strings`,
        );
      }
      copied[name.toLowerCase()] = isHeaderList(value)
        ? Object.freeze([...value])
        : value;
    }
    Object.freeze(copied);
  }
  return { headers: copied, type, variant };
}

/** Refuses a `Response` as a reply's body: a `Response` carries its own status. */
type NotAResponse<B> = B extends Response ? never : unknown;

/**
 * Refuses a body for a status HTTP defines without one (`204`, `205`,
 * `304`, a `1xx`): a message naming the problem, which no body is.
 */
type BodyAllowedFor<S, B> =
  IsBodiless<S> extends true
    ? [B] extends [undefined | null]
      ? unknown
      : "reply(): HTTP defines this status without a body"
    : unknown;

/**
 * Answers with `status` and no body, from a `returns()` handler:
 * `return reply(204)`.
 *
 * @param status The status, an integer from 100 to 599.
 * @throws RangeError when `status` is not an integer from 100 to 599.
 */
export function reply<const S extends number>(status: S): Reply<S>;
/**
 * Answers with `status` and `body`, from a `returns()` handler:
 * `return reply(404, { code: "NOT_FOUND" })`. The body is sent as any
 * returned value is (an object or an array as JSON, a string as text, bytes
 * as they are); `undefined` or `null` sends no body.
 *
 * `options` give the rest of the response, set after the status and before
 * the body: `headers` (`res.set()` for each), `type` (`res.type()`: the
 * media type the body is sent as) and `variant` (`res.variant()`: the
 * `variants()` variant it is):
 *
 * ```ts
 * return reply(201, user, { headers: { location: `/users/${user.id}` } });
 * return reply(200, toCsv(report), { type: "text/csv" });
 * ```
 *
 * Its type keeps the literal values written in the call, as `as const`
 * would, without `readonly`, so a route's types read `{ code: "NOT_FOUND" }`;
 * the headers' names are lower-cased. A `Response` is refused: return it as
 * it is instead. A body for a status HTTP defines without one (`204`,
 * `205`, `304`, a `1xx`) is refused too.
 *
 * @param status  The status, an integer from 100 to 599.
 * @param body    The body.
 * @param options The headers, media type and variant.
 * @throws RangeError when `status` is not an integer from 100 to 599.
 * @throws TypeError when `options` is not an object of those options.
 */
export function reply<
  const S extends number,
  const B,
  const O extends ReplyOptions = Record<never, never>,
>(
  status: S,
  body: B & NotAResponse<B> & BodyAllowedFor<S, B>,
  options?: O,
): Reply<S, ReplyBody<B>, HeadersOption<O>, TypeOption<O>, VariantOption<O>>;
export function reply(
  status: number,
  body?: Unchecked,
  options?: ReplyOptions,
): Reply<
  number,
  Unchecked,
  Readonly<Record<string, ReplyHeaderValue>> | undefined,
  string | undefined,
  string | undefined
> {
  return new Reply(status, body, options);
}

/** The statuses {@link redirect} takes. */
type RedirectCode = 301 | 302 | 303 | 307 | 308;

/** The redirect statuses, at run time. */
const REDIRECT_CODES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/** The replies {@link redirect} made: the router answers each with `res.redirect()`. */
const redirects = new WeakSet<object>();

/**
 * Answers with a redirect to `location`, from a `returns()` handler:
 * `return reply.redirect("/login")` (a `302`), or with a status,
 * `return reply.redirect(`/users/${id}`, 301)`.
 *
 * It is sent as `res.redirect(status, location)`: the `Location` header
 * URL-encoded, and the short body Express writes for the request's `Accept`
 * (none for `HEAD`). Its type records `location` as the reply's header, so
 * a `returns()` table that declares the status's `location` header checks
 * it.
 *
 * @param location The URL to redirect to.
 * @param status   `301`, `302` (the default), `303`, `307` or `308`.
 * @throws TypeError when `location` is not a non-empty string.
 * @throws RangeError when `status` is not a redirect status.
 */
function redirect<const L extends string>(
  location: L,
): Reply<302, undefined, { location: L }>;
function redirect<const L extends string, const S extends RedirectCode = 302>(
  location: L,
  status: S,
): Reply<S, undefined, { location: L }>;
function redirect<const L extends string>(
  location: L,
  status?: RedirectCode,
): Reply<RedirectCode, undefined, { location: L }> {
  if (typeof location !== "string" || location === "") {
    throw new TypeError(
      "reply.redirect(): the location must be a non-empty string",
    );
  }
  const code = status ?? 302;
  if (!REDIRECT_CODES.has(code)) {
    throw new RangeError(
      `reply.redirect(): the status must be 301, 302, 303, 307 or 308, got ${String(code)}`,
    );
  }
  const answer = new Reply<RedirectCode, undefined, { location: L }>(
    code,
    undefined,
    {
      headers: { location },
    },
  );
  redirects.add(answer);
  return answer;
}

reply.redirect = redirect;

/**
 * Whether `answer` came from `reply.redirect()`.
 *
 * @internal
 */
export function isRedirectReply(answer: object): boolean {
  return redirects.has(answer);
}
