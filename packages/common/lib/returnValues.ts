/**
 * `returns(handler)`: a route handler whose return value is sent as the
 * response when the handler sent none itself.
 *
 * By default a handler's return value is ignored, as in Express. Marking a
 * handler with {@link returns} opts that one handler in: the router reads its
 * return value (a promise's, once it settles) only where it already waits on
 * a handler that has not finished, so an unmarked route costs one check of
 * the marker.
 */
import type { BunResponse, BunResponseBody } from "./BunResponse";
import type { DtoClass } from "./classDto";
import type {
  OutboundDef,
  ResponseBinding,
  ResponseSchemas,
  RouterResponseSettings,
} from "./responseValidation";
import type { InferResponses } from "./types/responseTyping";
import type {
  ReplyProblems,
  ReturnFor,
  TableOf,
  UndeclaredErrorStatuses,
} from "./types/returnTyping";
import type { StandardSchemaV1 } from "./types/standardSchema";
import type {
  RouterErrorMiddlewareHandler,
  RouterHandler,
} from "./types/general";
import type { RouteCallback } from "./utils/route";
import { isErrorCallback, isHandlerCallback } from "./utils/route";
import { installResponseGate } from "./BunResponse";
import { isDtoClass } from "./classDto";
import { httpTransport } from "./contract/http";
import {
  attachContract,
  getContract,
  isSchema,
  makeContract,
} from "./contract/transport";
import { aliasRouteDoc } from "./docs/routeDoc";
import { isRedirectReply, Reply } from "./reply";
import {
  declaresVariants,
  mergeOutboundDefs,
  RESPONSE_BINDING,
  ResponseContractGate,
  readOutboundDef,
} from "./responseValidation";
import { isNodeReadableStream } from "./utils/general";
import {
  isAsyncGeneratorFunction,
  isAsyncIterable,
  isBinaryBody,
} from "./utils/native";

/** The property {@link returns} sets on a handler. */
const RETURNS_VALUE: unique symbol = Symbol("bunnery.returns");

/** The property `returns(table, handler)` keeps the table under. */
const RETURNS_TABLE: unique symbol = Symbol("bunnery.returnsTable");

/** On the wrapper that checks a `returns()` table: the handler it wraps. */
const RETURNS_HANDLER: unique symbol = Symbol("bunnery.returnsHandler");

/** What a handler returns, its promise's value awaited. */
type HandlerValue = BunResponseBody | void;

/** Any {@link Reply}, whatever its body, headers, media type and variant. */
type AnyReply = Reply<
  number,
  HandlerValue | Error,
  Readonly<Record<string, string | readonly string[]>> | undefined,
  string | undefined,
  string | undefined
>;

/** Whether `value` is a {@link Reply}. */
function isReply(value: HandlerValue): value is AnyReply {
  return value instanceof Reply;
}

/** Any route or error handler {@link returns} can mark. */
type AnyHandler = RouteCallback;

/** A function, as {@link returns} marks it: every marker is optional. */
type MarkedHandler = AnyHandler & {
  /** Set by {@link returns}. */
  [RETURNS_VALUE]?: true;
  /** The table `returns(table, handler)` declared, in contract form. */
  [RETURNS_TABLE]?: OutboundDef;
  /** How the router binds the table to its settings. */
  [RESPONSE_BINDING]?: ResponseBinding;
  /** On the wrapper that checks the table: the handler it wraps. */
  [RETURNS_HANDLER]?: AnyHandler;
};

/** Whether `value` is a function {@link returns} can mark: any function. */
function isMarkable(value: unknown): value is MarkedHandler {
  return typeof value === "function";
}

/**
 * Marks a route handler (or an error handler) so that what it returns is
 * sent as the response when it sent none itself:
 *
 * ```ts
 * app.get("/users/:id", returns(async (req) => db.user(req.params.id)));
 * ```
 *
 * The value, or what its promise resolves to, is sent once the handler
 * returns without having called `next()` or responded:
 *
 * - an object, an array, a number or a boolean as JSON (`res.json()`);
 * - a string as text (`res.send()`: `text/plain;charset=utf-8` unless a
 *   type was set);
 * - a `Response` as it is, and bytes, a `Blob`, a stream, `FormData` or
 *   `URLSearchParams` through `res.send()`;
 * - a `reply(status, body, options)` with its status, its headers, media
 *   type and variant, then its body the same way (no body for `undefined`
 *   or `null`); a `reply.redirect(location)` as `res.redirect()`;
 * - an `Error` goes to the error handlers, as if it had been thrown;
 * - `undefined`, `null` and the response object itself send nothing, and
 *   the request waits as it would without `returns()`.
 *
 * The status is whatever the handler set (`res.status(201); return user`
 * sends `201`), `200` otherwise; a `reply()`'s own status wins. A value
 * returned after the handler responded, or a function, symbol or bigint, is
 * not sent and logs one warning per route. A value is never sent once the
 * handler called `next()`. Middleware registered with `use()` is never
 * converted.
 *
 * Returns `handler` itself, with a marker property set: not a wrapper, so
 * its parameter count (which tells an error handler apart) and its identity
 * are unchanged. A function shared between routes is marked for every one
 * of them.
 *
 * Its type is the handler's own, plus a compile-time-only `__returns`
 * property carrying what the handler returns (a promise's value, awaited).
 * In a `defineRoutes()` registry, `RoutesOf` reads it: a route that declares
 * no `responses` gets the table its return type shows
 * (`ResponsesOfReturn`), and a route that does declare them is held to
 * them.
 *
 * @param handler The route handler, or error handler, to opt in.
 * @returns `handler`.
 */
export function returns<THandler extends AnyHandler>(
  handler: THandler,
): THandler & {
  /**
   * What the handler returns, its promise's value awaited. A phantom read
   * by `RoutesOf`; never present at run time.
   */
  readonly __returns?: Awaited<ReturnType<THandler>>;
};
/**
 * Marks a route handler as {@link returns}`(handler)` does, and declares its
 * responses, one schema per status: the same table, with the same shapes,
 * as `validate()`'s `responses` option (a schema as shorthand for its JSON
 * body, the full `{ headers, cookies, content }` form, `null` for no body,
 * `variants()`). A single schema is shorthand for `{ 200: schema }`.
 *
 * ```ts
 * app.get("/users/:id", returns({ 200: User, 404: NotFound }, async (req) => {
 *   const user = await db.user(req.params.id);
 *   if (!user) return reply(404, { code: "NOT_FOUND" });
 *   return user;
 * }));
 * ```
 *
 * - **The types** hold the handler to the table: each `reply(S, body)` must
 *   name a declared status and give what `res.send()` takes for it, a plain
 *   value what it takes for `200` (so a table without `200` takes none),
 *   and a returned error whose `status` type is a literal must be declared.
 *   `RoutesOf` reads the route's responses from the table.
 * - **At run time** the table checks what the route sends, as a
 *   validator's table does, under the router's `responseValidation`
 *   setting, with the router's `commonResponses` merged under it.
 * - **One table per route**: with a validator that declares `responses` as
 *   well, the two are checked as one, and a status both declare is a
 *   `ConfigError` when the route is registered.
 *
 * Returns `handler` with the marker and the table set. Where the router
 * checks responses, the route registers a wrapper that installs the check
 * before calling `handler`, with `handler`'s parameter count.
 *
 * @param table   The responses, by status, or one schema for the `200`.
 * @param handler The route handler, or error handler, to opt in.
 * @returns `handler`.
 * @throws TypeError when `table` is not a valid responses table, or
 *   `handler` is not a function.
 */
export function returns<
  const T extends ReturnsTable,
  A extends unknown[],
  R extends ReturnFor<T> | PromiseLike<ReturnFor<T>>,
>(
  table: T,
  handler: ((...args: A) => R) & DeclaredErrorsOnly<R, T>,
): TableChecked<R, T, A>;
export function returns(
  tableOrHandler: ReturnsTable | AnyHandler,
  handler?: AnyHandler,
): AnyHandler {
  if (handler === undefined) {
    if (!isMarkable(tableOrHandler)) {
      throw new TypeError("returns(): expected a handler function");
    }
    tableOrHandler[RETURNS_VALUE] = true;
    return tableOrHandler;
  }
  if (!isMarkable(handler)) {
    throw new TypeError(
      "returns(): expected a handler function after the responses table",
    );
  }
  const table = readOutboundDef(
    isSchema(tableOrHandler) || isDtoClass(tableOrHandler)
      ? { 200: tableOrHandler }
      : tableOrHandler,
    "returns(): the responses table",
  );
  const marked = handler;
  marked[RETURNS_VALUE] = true;
  marked[RETURNS_TABLE] = table;
  marked[RESPONSE_BINDING] = tableBinding(marked, table);
  // The table is the route's documented responses, as a validator's is.
  attachContract(
    marked,
    makeContract(httpTransport.spec, { outbound: table }, {}),
  );
  return marked;
}

/**
 * A `returns()` table as given: a status table (`validate()`'s `responses`
 * form), or one schema for the `200`.
 */
type ReturnsTable = ResponseSchemas | StandardSchemaV1 | DtoClass;

/**
 * Refuses a handler that can return an error whose literal status the table
 * does not declare, a `reply()` header its status does not declare, or an
 * answer to a status declared with `sse()`: `unknown` when there is none,
 * else a property the handler lacks, named for the problem, holding the
 * statuses or names.
 */
type DeclaredErrorsOnly<R, T> = [
  UndeclaredErrorStatuses<Awaited<R>, InferResponses<TableOf<T>>>,
] extends [never]
  ? ReplyProblems<Awaited<R>, InferResponses<TableOf<T>>>
  : {
      /** The statuses to add to the table, or not to return. */
      readonly "returns(): the handler can return an error whose status the table does not declare": UndeclaredErrorStatuses<
        Awaited<R>,
        InferResponses<TableOf<T>>
      >;
    };

/**
 * What `returns(table, handler)` gives back: the handler, with what it
 * returns and the table as phantoms for `RoutesOf`.
 */
type TableChecked<R, T, A extends unknown[]> = ((...args: A) => R) & {
  /**
   * What the handler returns, its promise's value awaited. A phantom read
   * by `RoutesOf`; never present at run time.
   */
  readonly __returns?: Awaited<R>;
  /**
   * The declared responses, `{ 200: schema }` for a single schema. A
   * phantom read by `RoutesOf`; never present at run time.
   */
  readonly __responses?: TableOf<T>;
};

/**
 * The binding a `returns()` table gives its handler: the router calls it
 * when it registers the route, with the router's `responseValidation`,
 * `responseOutput` and `commonResponses`. With nothing to check it answers
 * the handler itself; otherwise a wrapper with the handler's parameter
 * count that installs the table's check on the response, then calls the
 * handler.
 */
function tableBinding(
  handler: MarkedHandler,
  table: OutboundDef,
): ResponseBinding {
  const binding: ResponseBinding = {
    responses: table,
    bind: (settings: RouterResponseSettings) => {
      const mode = settings.mode ?? "off";
      const output = settings.output ?? "as-sent";
      const merged =
        settings.common.length === 0
          ? table
          : mergeOutboundDefs([...settings.common, table]);
      if (mode === "off" && !declaresVariants(merged) && output !== "parsed") {
        return handler;
      }
      const gate = new ResponseContractGate(
        merged,
        mode,
        settings.logger,
        undefined,
        output,
      );
      return gatedHandler(handler, table, gate, binding);
    },
  };
  return binding;
}

/**
 * A wrapper of `handler`, with its parameter count, marker and table, that
 * installs `gate` on the response before calling it. Its route doc, if
 * `describe()` records one, is the handler's.
 */
function gatedHandler(
  handler: MarkedHandler,
  table: OutboundDef,
  gate: ResponseContractGate,
  binding: ResponseBinding,
): AnyHandler {
  const marked = gatedCall(handler, gate);
  Object.defineProperty(marked, "length", { value: handler.length });
  Object.defineProperty(marked, "name", { value: handler.name });
  marked[RETURNS_VALUE] = true;
  marked[RETURNS_TABLE] = table;
  // An outer router binds the route again, from the handler as written.
  marked[RESPONSE_BINDING] = binding;
  marked[RETURNS_HANDLER] = handler;
  aliasRouteDoc(marked, handler);
  const contract = getContract(handler);
  if (contract !== undefined) attachContract(marked, contract);
  return marked;
}

/**
 * The call {@link gatedHandler} wraps around `handler`: as an error handler
 * for one of four parameters, as a route handler otherwise, `this` passed on.
 */
function gatedCall(
  handler: MarkedHandler,
  gate: ResponseContractGate,
): MarkedHandler {
  if (isErrorCallback(handler)) {
    return function returnsTableErrorHandler(
      this: void,
      error,
      req,
      res,
      next,
    ) {
      installResponseGate(res, gate);
      return handler.call(this, error, req, res, next);
    } satisfies RouterErrorMiddlewareHandler;
  }
  if (isHandlerCallback(handler)) {
    return function returnsTableHandler(this: void, req, res, next) {
      installResponseGate(res, gate);
      return handler.call(this, req, res, next);
    } satisfies RouterHandler;
  }
  return handler;
}

/**
 * The handler as `returns(table, handler)` gave it, for a callback that may
 * be the wrapper that checks its table; any other callback as it is.
 *
 * @internal
 */
export function unwrapReturnsHandler(callback: MarkedHandler): AnyHandler {
  return typeof callback === "function"
    ? (callback[RETURNS_HANDLER] ?? callback)
    : callback;
}

/**
 * The table `returns(table, handler)` declared on `callback`, in contract
 * form; `undefined` for any other callback.
 *
 * @internal
 */
export function returnsTableOf(
  callback: MarkedHandler,
): OutboundDef | undefined {
  return typeof callback === "function" ? callback[RETURNS_TABLE] : undefined;
}

/**
 * Whether {@link returns} marked `callback`.
 *
 * @internal
 */
export function returnsValue(callback: MarkedHandler | undefined): boolean {
  return callback?.[RETURNS_VALUE] === true;
}

/**
 * What {@link sendReturnValue} did with a value:
 *
 * - `"sent"`: a response was started;
 * - `"error"`: the value is an `Error`, to be handled as a thrown one;
 * - `"none"`: nothing to send (`undefined`, `null`, the response itself);
 * - `"unsendable"`: a function, symbol or bigint, not sent.
 *
 * @internal
 */
export type ReturnOutcome = "sent" | "error" | "none" | "unsendable";

/** Whether `value` is a body `res.send()` passes on as it is. */
function isNativeBody(value: object): boolean {
  return (
    value instanceof Response ||
    isBinaryBody(value) ||
    value instanceof Blob ||
    value instanceof ReadableStream ||
    value instanceof FormData ||
    value instanceof URLSearchParams ||
    isNodeReadableStream(value) ||
    isAsyncIterable(value)
  );
}

/**
 * Sends a marked handler's return `value` on `response`, which has sent
 * nothing yet. A {@link Reply} sets its status first, then sends its body
 * the same way, or ends the response with no body for `undefined` or
 * `null`.
 *
 * @throws TypeError naming the route when a `Reply` holds a `Response`;
 *   the error a `Reply` holds as its body, to be handled as a thrown one.
 * @internal
 */
export function sendReturnValue(
  /** What the handler returned (awaited). */
  value: HandlerValue,
  /** The request's response. */
  response: BunResponse,
  /** The request's method, for an error's message. */
  method: string,
  /** The route's path as registered, for an error's message. */
  path: string | null | undefined,
): ReturnOutcome {
  if (value === undefined || value === null || value === response) {
    return "none";
  }
  if (isReply(value)) {
    return sendReply(value, response, method, path);
  }
  return sendBody(value, response);
}

/**
 * Sends a {@link Reply}: its status, its headers, media type and variant,
 * then its body or none. A `reply.redirect()` is sent with
 * `res.redirect()`.
 */
function sendReply(
  answer: AnyReply,
  response: BunResponse,
  method: string,
  path: string | null | undefined,
): ReturnOutcome {
  const body = answer.body;
  if (body instanceof Response) {
    throw new TypeError(
      `${method} ${path}: reply() cannot send a Response as its body; return the Response itself, which carries its own status.`,
    );
  }
  if (body instanceof Error) {
    throw body;
  }
  if (body !== undefined && body !== null && !isSendable(body)) {
    return "unsendable";
  }
  const headers = answer.headers;
  if (isRedirectReply(answer)) {
    response.redirect(answer.status, String(headers?.location));
    return "sent";
  }
  response.status(answer.status);
  if (headers !== undefined) {
    for (const name of Object.keys(headers)) {
      response.set(name, headers[name]);
    }
  }
  if (answer.type !== undefined) response.type(answer.type);
  if (answer.variant !== undefined) response.variant(answer.variant);
  if (body === undefined || body === null) {
    void response.end();
    return "sent";
  }
  return sendBody(body, response);
}

/** Whether `value` can be a body: not a function (an async generator function aside), a symbol or a bigint. */
function isSendable(value: HandlerValue | Error): boolean {
  switch (typeof value) {
    case "function":
      return isAsyncGeneratorFunction(value);
    case "symbol":
    case "bigint":
      return false;
    default:
      return true;
  }
}

/** Sends one returned value (not `undefined`, `null`, a `Reply` or the response) by its kind. */
function sendBody(
  value: HandlerValue | Error,
  response: BunResponse,
): ReturnOutcome {
  if (value === null) {
    return "none";
  }
  switch (typeof value) {
    case "string":
      response.send(value);
      return "sent";
    case "number":
    case "boolean":
      response.json(value);
      return "sent";
    case "object":
      if (value instanceof Error) {
        return "error";
      }
      if (isNativeBody(value)) {
        response.send(value);
      } else {
        response.json(value);
      }
      return "sent";
    case "function":
      if (isAsyncGeneratorFunction(value)) {
        response.send(value);
        return "sent";
      }
      return "unsendable";
    default:
      return "unsendable";
  }
}

/** A returned value, described for a warning. */
function describeValue(value: HandlerValue | Error): string {
  if (isReply(value)) {
    const body = value.body;
    return body === undefined || body === null || isSendable(body)
      ? `a reply(${value.status})`
      : `a reply(${value.status}) holding ${describeValue(body)}`;
  }
  if (Array.isArray(value)) {
    return "an array";
  }
  if (value instanceof Response) {
    return "a Response";
  }
  switch (typeof value) {
    case "object":
      return value === null ? "null" : "an object";
    case "string":
      return "a string";
    case "number":
      return "a number";
    case "boolean":
      return "a boolean";
    case "bigint":
      return "a bigint";
    case "function":
      return "a function";
    case "symbol":
      return "a symbol";
    default:
      return "a value";
  }
}

/**
 * The warning for route `route` (`METHOD path`) whose `returns()` handler
 * returned `value`, which was not sent: `"unsendable"` for a value that
 * cannot be a body, `"after-send"` for one returned after the handler
 * responded.
 *
 * @internal
 */
export function returnValueWarning(
  /** `METHOD path`, the path as registered. */
  route: string,
  /** What the handler returned. */
  value: HandlerValue,
  /** Why it was not sent. */
  reason: "unsendable" | "after-send",
): string {
  return reason === "unsendable"
    ? `${route}: the returns() handler returned ${describeValue(value)}, which cannot be sent as a response body; nothing was sent.`
    : `${route}: the returns() handler returned ${describeValue(value)} after it had already responded; the value was ignored.`;
}

/**
 * Whether a value a `returns()` handler gave back after responding deserves
 * the after-send warning: anything but `undefined`, `null`, the response
 * itself and what `next()` returns (`return next()` is ordinary).
 *
 * @internal
 */
export function isStrayReturn(
  /** What the handler returned. */
  value: HandlerValue,
  /** The request's response. */
  response: BunResponse,
  /** Whether the handler called `next()`. */
  nextCalled: boolean,
): boolean {
  return (
    !nextCalled && value !== undefined && value !== null && value !== response
  );
}
