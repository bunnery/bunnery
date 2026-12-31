/**
 * A request a page sends with the typed client, with its failure read
 * ({@link useRequest}), and the countdown a limit's failure asks for
 * ({@link useWait}).
 */
import type { AuthProblem } from "./errors";
import { useCallback, useEffect, useState } from "react";
import { problemFromThrown, problemOf } from "./errors";
import { useCall } from "./useCall";

/** A client call's result, as the typed client answers: its data, or its failed answer. */
export type CallResult<T, TError> =
  | {
      /** A 2xx answer. */
      readonly ok: true;
      /** Its status. */
      readonly status: number;
      /** Its body. */
      readonly data: T;
    }
  | {
      /** Any other answer. */
      readonly ok: false;
      /** Its status. */
      readonly status: number;
      /** Its body, as it came. */
      readonly error: TError;
      /** Its headers, by lower-case name. */
      readonly headers?: Readonly<Record<string, string | undefined>>;
    };

/** The client's header record as `Headers`. */
function headersOf(
  record: Readonly<Record<string, string | undefined>> | undefined,
): Headers {
  const headers = new Headers();
  if (record === undefined) return headers;
  for (const [name, value] of Object.entries(record)) {
    if (value !== undefined) headers.set(name, value);
  }
  return headers;
}

/** A request a form sends, and where it is. */
export interface Request<T, A extends unknown[]> {
  /** Sends it; resolves to the answer, or `undefined` when it failed (see `problem`) or was aborted. */
  readonly send: (...args: A) => Promise<T | undefined>;
  /** Whether it is out. */
  readonly busy: boolean;
  /** The last failure, read, until the next send or `clear()`. */
  readonly problem: AuthProblem | null;
  /** Forgets the last failure. */
  readonly clear: () => void;
}

/** One request a page sends with the typed client; see {@link Request}. */
export function useRequest<T, TError, A extends unknown[] = []>(
  fn: (signal: AbortSignal, ...args: A) => Promise<CallResult<T, TError>>,
): Request<T, A> {
  const [problem, setProblem] = useState<AuthProblem | null>(null);
  const call = useCall<T, A>(async (signal, ...args) => {
    let result: CallResult<T, TError>;
    try {
      result = await fn(signal, ...args);
    } catch (error) {
      const read = signal.aborted ? null : problemFromThrown(error);
      if (read !== null) setProblem(read);
      throw error;
    }
    if (!result.ok) {
      if (!signal.aborted) {
        setProblem(
          problemOf({
            status: result.status,
            error: result.error,
            headers: headersOf(result.headers),
          }),
        );
      }
      throw new Error(`answered ${result.status}`);
    }
    return result.data;
  });
  const { run } = call;
  const send = useCallback(
    (...args: A) => {
      setProblem(null);
      return run(...args);
    },
    [run],
  );
  return {
    send,
    busy: call.state.status === "running",
    problem,
    clear: useCallback(() => setProblem(null), []),
  };
}

/** The seconds left of `problem`'s wait, counting down once a second; `0` when there is none. */
export function useWait(problem: AuthProblem | null): number {
  const [state, setState] = useState(() => ({
    problem,
    left: problem?.retryAfter ?? 0,
  }));
  if (state.problem !== problem) {
    setState({ problem, left: problem?.retryAfter ?? 0 });
  }
  useEffect(() => {
    const total = problem?.retryAfter ?? 0;
    if (total <= 0) return;
    const started = Date.now();
    const timer = setInterval(() => {
      const left = Math.max(
        0,
        total - Math.floor((Date.now() - started) / 1000),
      );
      setState((now) => (now.problem === problem ? { problem, left } : now));
      if (left === 0) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [problem]);
  return state.problem === problem ? state.left : (problem?.retryAfter ?? 0);
}
