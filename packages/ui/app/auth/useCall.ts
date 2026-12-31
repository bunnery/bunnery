/**
 * `useCall`: one request a page makes, with its state — idle, running, its
 * answer or its failure — and a way to run it again. It stands in for
 * TanStack Query on these pages, which are single requests and forms: a call
 * runs when `run()` is called (or at once with `immediate`), a newer `run()`
 * aborts the one still out, and unmounting aborts it and drops its answer.
 */
import { readError } from "@bunnery/contract";
import { useCallback, useEffect, useRef, useState } from "react";

/** Where a call is. */
export type CallState<T> =
  | {
      readonly status: "idle";
      readonly data?: undefined;
      readonly error?: undefined;
    }
  | {
      readonly status: "running";
      readonly data?: T;
      readonly error?: undefined;
    }
  | { readonly status: "done"; readonly data: T; readonly error?: undefined }
  | { readonly status: "failed"; readonly data?: T; readonly error: Error };

/** A call and its controls. */
export interface Call<T, A extends unknown[]> {
  /** Where it is; `data` keeps the last answer while a new run is out. */
  readonly state: CallState<T>;
  /** Runs it (aborting a run still out); resolves to the answer, or `undefined` when it failed or was aborted. */
  readonly run: (...args: A) => Promise<T | undefined>;
  /** Runs it again with the last run's arguments. */
  readonly retry: () => Promise<T | undefined>;
  /** Aborts a run still out, and goes back to idle. */
  readonly reset: () => void;
}

/** Options of {@link useCall}. */
export interface UseCallOptions<A extends unknown[]> {
  /** Run at mount with these arguments. */
  immediate?: A;
}

/** Whether `error` is an abort, which no page reports. */
export function isAbort<TError>(error: TError): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "AbortError"
  );
}

/**
 * One call: `fn` receives the arguments of `run()` and an `AbortSignal` it
 * passes on to the request.
 */
export function useCall<T, A extends unknown[] = []>(
  fn: (signal: AbortSignal, ...args: A) => Promise<T>,
  options: UseCallOptions<A> = {},
): Call<T, A> {
  const [state, setState] = useState<CallState<T>>(
    options.immediate === undefined
      ? { status: "idle" }
      : { status: "running" },
  );
  const latest = useRef(fn);
  latest.current = fn;
  const out = useRef<AbortController | null>(null);
  const lastArgs = useRef<A | undefined>(options.immediate);
  const mounted = useRef(true);

  const run = useCallback(async (...args: A): Promise<T | undefined> => {
    out.current?.abort();
    const controller = new AbortController();
    out.current = controller;
    lastArgs.current = args;
    setState((previous) => ({ status: "running", data: previous.data }));
    try {
      const data = await latest.current(controller.signal, ...args);
      if (controller.signal.aborted || !mounted.current) return undefined;
      setState({ status: "done", data });
      return data;
    } catch (error) {
      if (controller.signal.aborted || !mounted.current || isAbort(error))
        return undefined;
      setState((previous) => ({
        status: "failed",
        data: previous.data,
        error: readError(error),
      }));
      return undefined;
    } finally {
      if (out.current === controller) out.current = null;
    }
  }, []);

  const retry = useCallback((): Promise<T | undefined> => {
    const args = lastArgs.current;
    return args === undefined ? Promise.resolve(undefined) : run(...args);
  }, [run]);
  const reset = useCallback(() => {
    out.current?.abort();
    out.current = null;
    setState({ status: "idle" });
  }, []);

  const { immediate } = options;
  useEffect(() => {
    mounted.current = true;
    if (immediate !== undefined) void run(...immediate);
    return () => {
      mounted.current = false;
      out.current?.abort();
      out.current = null;
    };
    // Runs once, at mount: `immediate` is the first render's arguments.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  return { state, run, retry, reset };
}
