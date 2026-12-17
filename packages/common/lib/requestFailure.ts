import type { BunResponse } from "./BunResponse";
import { AsyncLocalStorage } from "node:async_hooks";
import { BunRequest } from "./BunRequest";
import { defineHidden, isObject } from "./utils/native";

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
 * What `error.req` reads: the request `error` is being answered for where it
 * is read, so each request's error handlers see their own. Elsewhere it is the
 * one request the error was raised for, and `undefined` once there were two:
 * never another request.
 */
function requestOf(error: object): BunRequest | undefined {
  for (const failure of [answering.getStore(), tracking.getStore()?.failure]) {
    if (failure?.error === error) {
      return failure.req;
    }
  }
  return raised.get(error)?.req;
}

/**
 * `error`, raised while `req` was handled, on its way to the error handling.
 * An object is passed on as it is; a primitive is wrapped in an `Error`.
 *
 * An error that can take it gets a non-enumerable `req` (so a logger does not
 * print the request), which reads as {@link requestOf} and is replaced by
 * assigning to it.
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
      set: (value: unknown) => defineHidden(thrown, "req", value),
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
