/**
 * `requestId()`: one id per request, read from a trusted proxy's
 * `x-request-id` or made fresh, put on `req.id`, echoed on the response and
 * bound into `req.log`.
 */
import type { BunRequest } from "./BunRequest";
import type { BunResponse } from "./BunResponse";
import type { NextFunction } from "./types/general";
import { echoRequestId, routerLoggerOf, trustsPeer } from "./BunRequest";
import { ConfigError } from "./errors";

/** The options of {@link requestId}. Each is read once, when the middleware is built. */
export interface RequestIdOptions {
  /**
   * The header an incoming id is read from and the id is echoed in, on every
   * response the request gets (error answers included). Case-insensitive.
   * Defaults to `"x-request-id"`.
   */
  header?: string;
  /**
   * When an incoming id is believed:
   *
   * - `"proxy"` (the default): only from a socket peer the adapter's (or
   *   router's) `trustProxy` setting trusts, so with `trustProxy` off it never
   *   is;
   * - `true`: from anyone;
   * - `false`: never; every request gets a fresh id.
   *
   * A believed id must also be 1 to 128 characters of `A-Z a-z 0-9 . _ : -`;
   * any other value (a newline, 4 KB of text) is replaced by a fresh one, so a
   * client cannot write into the logs through it.
   */
  trust?: "proxy" | boolean;
  /**
   * Makes a fresh id. Defaults to `Bun.randomUUIDv7()`: time-ordered, so ids
   * sort in logs. What it returns is sent as a header value, so it must be
   * one (no line breaks).
   */
  generate?: (req: BunRequest) => string;
  /**
   * `true` (the default): `req.log` binds `{ requestId }`, made on first
   * read. `false`: `req.log` is the router's logger with nothing bound, for
   * an app whose own logger adds the id.
   */
  log?: boolean;
}

/** The longest incoming id believed. */
const MAX_REQUEST_ID_LENGTH = 128;

/**
 * Whether `value` is 1 to 128 characters of `A-Z a-z 0-9 . _ : -`: a
 * char-code loop, no regular expression.
 */
function isAcceptableRequestId(value: string): boolean {
  const length = value.length;
  if (length === 0 || length > MAX_REQUEST_ID_LENGTH) {
    return false;
  }
  for (let index = 0; index < length; index++) {
    const code = value.charCodeAt(index);
    if (
      (code >= 48 && code <= 58) || // 0-9 and ":"
      (code >= 65 && code <= 90) || // A-Z
      (code >= 97 && code <= 122) || // a-z
      code === 45 || // -
      code === 46 || // .
      code === 95 // _
    ) {
      continue;
    }
    return false;
  }
  return true;
}

/** The default `generate`: a time-ordered UUID. */
function generateRequestId(): string {
  return Bun.randomUUIDv7();
}

/** Whether `name` is a header field name (an RFC 9110 token). */
function isHeaderName(name: string): boolean {
  if (name.length === 0) {
    return false;
  }
  for (let index = 0; index < name.length; index++) {
    const code = name.charCodeAt(index);
    const ok =
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      "!#$%&'*+-.^_`|~".includes(name[index]);
    if (!ok) {
      return false;
    }
  }
  return true;
}

/**
 * A middleware that gives each request an id: `req.id`, echoed on the
 * response in `x-request-id`, and bound into `req.log` as `requestId`.
 *
 * An incoming `x-request-id` is believed only from a proxy `trustProxy`
 * trusts (the `trust` option), and only when it is 1 to 128 characters of
 * `A-Z a-z 0-9 . _ : -`; otherwise the id is a fresh `Bun.randomUUIDv7()`.
 * A request id names one attempt; retries of one operation get one id each.
 *
 * Register it first, so every later middleware and the error handlers see
 * the id:
 *
 * ```ts
 * app.use(requestId());
 * app.get("/x", (req, res) => {
 *   req.log.info("hello"); // carries { requestId }
 *   res.send(req.id);
 * });
 * ```
 *
 * @throws ConfigError for an invalid option.
 */
export function requestId(
  options: RequestIdOptions = {},
): (req: BunRequest, res: BunResponse, next: NextFunction) => void {
  if (options === null || typeof options !== "object") {
    throw new ConfigError("requestId(): options must be an object");
  }
  const header = options.header ?? "x-request-id";
  if (typeof header !== "string" || !isHeaderName(header)) {
    throw new ConfigError(
      `requestId(): header must be a header name, got ${JSON.stringify(header)}`,
    );
  }
  const trust = options.trust ?? "proxy";
  if (trust !== "proxy" && trust !== true && trust !== false) {
    throw new ConfigError(
      `requestId(): trust must be "proxy", true or false, got ${JSON.stringify(trust)}`,
    );
  }
  const generate = options.generate ?? generateRequestId;
  if (typeof generate !== "function") {
    throw new ConfigError("requestId(): generate must be a function");
  }
  const log = options.log ?? true;
  if (typeof log !== "boolean") {
    throw new ConfigError("requestId(): log must be true or false");
  }
  const name = header.toLowerCase();

  return function requestIdMiddleware(
    req: BunRequest,
    res: BunResponse,
    next: NextFunction,
  ): void {
    let id: string | null = null;
    if (trust !== false) {
      id = req.headersObj.get(name);
      if (
        id !== null &&
        (!isAcceptableRequestId(id) || (trust === "proxy" && !trustsPeer(req)))
      ) {
        id = null;
      }
    }
    req.id = id ?? generate(req);
    if (!log) {
      req.log = routerLoggerOf(req);
    }
    res.setHeader(name, req.id);
    echoRequestId(req, name);
    next();
  };
}
