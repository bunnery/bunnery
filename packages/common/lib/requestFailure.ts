import type { BunResponse } from "./BunResponse";
import type {
  NextFunction,
  RouterErrorMiddlewareHandler,
} from "./types/general";
import { AsyncLocalStorage } from "node:async_hooks";
import { BunRequest } from "./BunRequest";
import { isObject } from "./utils/native";

/**
 * How an adapter carries a failed request to its error handling. Shared by
 * @bunnery/common's and @bunnery/nest's adapters; not part of the public API.
 *
 * The request travels **beside** the error, never on it. One error object can
 * reach several requests at once (a shared connection promise that rejects, a
 * constant error many handlers throw), so anything written on it belongs to
 * whichever request wrote last, and a frozen one takes no writes at all.
 */
export class RequestFailure {
  constructor(
    /** What was thrown, unchanged; a primitive wrapped in an `Error` (see {@link failRequest}). */
    // eslint-disable-next-line n/handle-callback-err -- `error` is what this carries, not a callback's
    readonly error: unknown,
    /** The request it was raised for; `undefined` when none had been built, or for a request timeout. */
    readonly req: BunRequest | undefined,
    /** The response the error handlers answer on, when the request already had one. */
    public res?: BunResponse,
  ) {}
}

/** Where an application's override of the request handler leaves its failure. */
interface FailureSlot {
  /** The failure {@link releaseError} last unwrapped for it. */
  failure?: RequestFailure;
}

/** The failure being answered, for everything its error handlers start. */
const answering = new AsyncLocalStorage<RequestFailure>();

/** The slot of the {@link trackFailure} call being run. */
const tracking = new AsyncLocalStorage<FailureSlot>();

/**
 * The failure each error was raised with, for where none is being answered (a
 * log entry read later, a server an application runs itself); `undefined` once
 * the error was raised for a second request.
 */
const raised = new WeakMap<object, RequestFailure | undefined>();

/**
 * What was assigned to `error.req`, for each error: per request (or per
 * failure without one, a timed-out request's), so each request reads back
 * only its own assignment; under the error itself, one made outside any
 * request's error handling.
 */
const assigned = new WeakMap<object, WeakMap<object, unknown>>();

/** The failure of `error` being handled where this runs, if any. */
function scopeOf(error: object): RequestFailure | undefined {
  for (const failure of [answering.getStore(), tracking.getStore()?.failure]) {
    if (failure?.error === error) {
      return failure;
    }
  }
  return undefined;
}

/**
 * Where an assignment to `error.req` made here is kept, and read back from:
 * the request being handled, else the one request the error was raised for,
 * else the error itself.
 */
function assignmentKey(error: object): object {
  const failure = scopeOf(error) ?? raised.get(error);
  return failure === undefined ? error : (failure.req ?? failure);
}

/**
 * What `error.req` reads: the request `error` is being answered for where it
 * is read, so each request's error handlers see their own. Elsewhere it is the
 * one request the error was raised for, and `undefined` once there were two:
 * never another request. A value assigned to it is read back where it was
 * assigned (the same request's handling), and nowhere else.
 */
function requestOf(error: object): unknown {
  const values = assigned.get(error);
  const key = assignmentKey(error);
  if (values !== undefined && values.has(key)) {
    return values.get(key);
  }
  return key === error ? undefined : (scopeOf(error) ?? raised.get(error))?.req;
}

/** Records `value`, assigned to `error.req`, for where it was assigned; see {@link requestOf}. */
function assignRequest(error: object, value: unknown): void {
  let values = assigned.get(error);
  if (values === undefined) {
    values = new WeakMap();
    assigned.set(error, values);
  }
  values.set(assignmentKey(error), value);
}

/**
 * `error`, raised while `req` was handled, on its way to the error handling.
 * An object is passed on as it is; a primitive is wrapped in an `Error`.
 *
 * An error that can take it gets a non-enumerable `req` (so a logger does not
 * print the request), which reads as {@link requestOf}; assigning to it
 * replaces what it reads for the request being handled only
 * ({@link assignRequest}), never on the error, which other requests may share.
 */
export function failRequest(
  error: unknown,
  req: BunRequest,
  res?: BunResponse,
): RequestFailure {
  const thrown: object = isObject(error) ? error : new Error(String(error));
  try {
    Object.defineProperty(thrown, "req", {
      get: () => requestOf(thrown),
      set: (value: unknown) => assignRequest(thrown, value),
      enumerable: false,
      configurable: true,
    });
  } catch {
    // Not extensible, or a non-configurable `req` already: left alone.
  }
  const failure = new RequestFailure(thrown, req, res);
  const shared = raised.has(thrown) && raised.get(thrown)?.req !== req;
  raised.set(thrown, shared ? undefined : failure);
  return failure;
}

/**
 * The failure behind what the adapter's error handling was given: the
 * pipeline's own, or, for an error that came without one (raised before the
 * request was built, or by response finalisation), one with no request,
 * whatever the error itself says.
 */
export function toFailure(thrown: unknown): RequestFailure {
  return thrown instanceof RequestFailure
    ? thrown
    : new RequestFailure(thrown, undefined);
}

/**
 * What was thrown, for code outside the adapters, which must never see a
 * {@link RequestFailure}: an application's override of the request handler, or
 * a server it runs itself around one.
 */
export function releaseError(thrown: unknown): unknown {
  if (!(thrown instanceof RequestFailure)) {
    return thrown;
  }
  const slot = tracking.getStore();
  if (slot !== undefined) {
    slot.failure = thrown;
  }
  return thrown.error;
}

/**
 * Runs `handle`, an application's override of the adapter's request handler,
 * giving an error it lets through its {@link RequestFailure} back.
 */
export function trackFailure<T>(handle: () => T | Promise<T>): T | Promise<T> {
  const slot: FailureSlot = {};
  const rethrow = (error: unknown): never => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- passes on whatever was thrown, for `toFailure` to read
    throw slot.failure?.error === error ? slot.failure : error;
  };
  let handled: T | Promise<T>;
  try {
    handled = tracking.run(slot, handle);
  } catch (error) {
    return rethrow(error);
  }
  return handled instanceof Promise ? handled.catch(rethrow) : handled;
}

/**
 * Runs `answer`, the error handling of `failure`, so that
 * {@link currentFailure} finds it there and in everything it starts.
 */
export function answerFailure<T>(failure: RequestFailure, answer: () => T): T {
  return answering.run(failure, answer);
}

/**
 * Calls `handler`, an error handler the router runs for `req` with `error`,
 * so that `error.req` reads as `req` in it and in everything it starts
 * (or as what `req`'s handling assigned to it), however many other requests
 * the same error reaches. An error that is not an object is passed on as it
 * is. Error path only: the router calls it for error handlers alone.
 */
export function callErrorHandler(
  handler: RouterErrorMiddlewareHandler,
  error: unknown,
  req: BunRequest,
  res: BunResponse,
  next: NextFunction,
): unknown {
  if (!isObject(error)) {
    return handler(error, req, res, next);
  }
  return answering.run(
    failRequest(error, req, res),
    handler,
    error,
    req,
    res,
    next,
  );
}

/**
 * The failure being answered for `error`. Outside the adapter's own error
 * handling (an application calling `handleRequestError` itself), it is what
 * `error.req` says.
 */
export function currentFailure(error: unknown): RequestFailure {
  const failure = answering.getStore();
  if (failure !== undefined && failure.error === error) {
    return failure;
  }
  const req: unknown = isObject(error) ? Reflect.get(error, "req") : undefined;
  if (!(req instanceof BunRequest)) {
    return new RequestFailure(error, undefined);
  }
  const known = raised.get(error as object);
  return known?.req === req ? known : new RequestFailure(error, req);
}
