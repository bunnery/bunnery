/**
 * What the HTTP adapters log for an error nothing handled: the error, less
 * what must not reach a log.
 *
 * - The error's `body` field is never logged. A body that does not parse is
 *   refused with the text in `err.body`, as body-parser's error carries it,
 *   so an error handler can read it; a log is the wrong place for it (a
 *   password in a malformed sign-in, say).
 * - In production (`NODE_ENV=production`), a client error (4xx) is logged
 *   without its stack: the client's doing, not the code's. A body that does
 *   not parse is logged without the parser's reason too, which can quote the
 *   body (`Unexpected identifier "…"`).
 * - A server error (5xx), and every error outside production, keeps its
 *   stack and message.
 *
 * The error itself is left as it is; what is logged is a copy.
 */

/** The `type` of a body that does not parse as the type it declares. */
const PARSE_FAILED = "entity.parse.failed";

/** The own properties the copy leaves out or sets itself. */
const OWN_REPLACED: ReadonlySet<string | symbol> = new Set([
  "body",
  "message",
  "stack",
]);

/** What production logs in place of a refused body's parser reason. */
const PARSE_FAILED_MESSAGE = "the request body does not parse";

/**
 * The value to log for `error`, an error nothing handled whose answer has
 * `status`: a copy of an `Error` without its `body` field (and, for a 4xx in
 * production, without its stack), or `error` unchanged when it is not an
 * `Error` or has nothing to leave out.
 */
export function loggedError<TValue>(
  error: TValue,
  status: number,
  env: string | undefined = Bun.env.NODE_ENV,
): TValue | Error {
  if (!(error instanceof Error)) return error;
  const quiet = env === "production" && status < 500;
  if (!quiet && !Object.hasOwn(error, "body")) return error;
  const parseFailed =
    Object.getOwnPropertyDescriptor(error, "type")?.value === PARSE_FAILED;
  const message = quiet && parseFailed ? PARSE_FAILED_MESSAGE : error.message;
  const copy = new Error(message);
  copy.name = error.name;
  copy.stack = quiet ? `${error.name}: ${message}` : error.stack;
  // Every own property but these, non-enumerable ones included (the
  // error's `req` stays readable, and hidden from a logger as before).
  for (const key of Reflect.ownKeys(error)) {
    if (OWN_REPLACED.has(key) || (quiet && key === "cause")) continue;
    const descriptor = Object.getOwnPropertyDescriptor(error, key);
    if (descriptor !== undefined) Object.defineProperty(copy, key, descriptor);
  }
  return copy;
}
