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

/**
 * What `reply()` returns: a status and a body, frozen. A `returns()` handler
 * returns one to answer with that status; the router sets the status, then
 * sends the body as it sends any returned value (an object or an array as
 * JSON, a string as text, bytes as they are), or no body at all for
 * `undefined` or `null`.
 *
 * A class, so the router tells one apart with `instanceof`, a test can check
 * a handler's result the same way, and an object of the same shape (a
 * user's own `{ status, body }`) is never taken for one: that is sent as
 * JSON like any object. Build one with {@link reply}.
 *
 * @typeParam S The status, a number literal.
 * @typeParam B The body's type; `undefined` for none.
 */
export class Reply<const S extends number = number, B = undefined> {
  /** Makes the class nominal in the types: a plain object of the same shape is not a `Reply`. */
  declare private readonly __reply: true;
  /** The status the reply answers with, an integer from 100 to 599. */
  readonly status: S;
  /** The body sent with it; `undefined` (or `null`) for none. */
  readonly body: B;

  /**
   * @param status The status, an integer from 100 to 599.
   * @param body   The body, `undefined` for none.
   * @throws RangeError when `status` is not an integer from 100 to 599.
   */
  constructor(status: S, body: B) {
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
    Object.freeze(this);
  }
}

/** Refuses a `Response` as a reply's body: a `Response` carries its own status. */
type NotAResponse<B> = B extends Response ? never : unknown;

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
 * Its type keeps the literal values written in the call, as `as const`
 * would, without `readonly`, so a route's types read `{ code: "NOT_FOUND" }`.
 * A `Response` is refused: return it as it is instead.
 *
 * @param status The status, an integer from 100 to 599.
 * @param body   The body.
 * @throws RangeError when `status` is not an integer from 100 to 599.
 */
export function reply<const S extends number, const B>(
  status: S,
  body: B & NotAResponse<B>,
): Reply<S, ReplyBody<B>>;
export function reply(status: number, body?: unknown): Reply<number, unknown> {
  return new Reply(status, body);
}
