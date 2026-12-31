/**
 * The security app's API client: @bunnery/client's typed calls over the
 * generated route map (`routes.gen.ts`, `bun run gen:client`), through one
 * `fetch` that adds what every call needs — the CSRF header on a mutation,
 * the break-glass token while a session lasts (and forgets it when the API
 * refuses it) —
 * and turns every failure into this app's {@link ApiError} (except the live
 * stream's, which @bunnery/client's `sse` reads to decide whether to reconnect).
 *
 * For the idle timeout (idle-timeout plan §9) it also tells the app when the
 * API refused the session itself (`401 session_expired` or
 * `session_locked`) on any call but the idle binding's own (`/session`), and
 * holds every other call while the page is covered, so nothing polls behind
 * a locked screen.
 */
import type { Client, ClientMiddleware } from "@bunnery/client";
import type { SecurityUiConfig } from "../../../lib/security/browser/config.ts";
import type { BreakGlassStore } from "../session/breakGlass";
import type { Routes } from "./routes.gen";
import { createClient, NetworkError } from "@bunnery/client";
import { ApiError, errorFromResponse, isApiError } from "./errors";
import { manifest } from "./routes.gen";

/** The codes of a `401` that refuses the session itself: none, or ended by the idle timeout. */
const REFUSED_SESSION: ReadonlySet<string> = new Set([
  "unauthenticated",
  "session_expired",
]);

/** The codes of a `401` that the idle timeout gave: the session ended or is locked. */
const IDLE_REFUSALS: Readonly<Record<string, "expired" | "locked">> = {
  session_expired: "expired",
  session_locked: "locked",
};

/** Why the API refused a session for the idle timeout: it ended, or it is locked. */
export type SessionRefusal = "expired" | "locked";

/** Whether `error` is an idle-timeout refusal (`401 session_expired` or `session_locked`), which the idle guard answers rather than the sign-in redirect. */
export function isIdleRefusal(error: unknown): error is ApiError {
  return (
    isApiError(error) &&
    error.status === 401 &&
    IDLE_REFUSALS[error.code] !== undefined
  );
}

/** The client and what it is built on. */
export interface SecurityClient {
  /** The typed client: `api.client.get("/meta")`. */
  readonly client: Client<Routes>;
  /** The API's base (`config.apiBase`). */
  readonly base: string;
  /** The break-glass session. */
  readonly breakGlass: BreakGlassStore;
  /** `fetch` with the app's headers (the live stream and the documents use it). */
  readonly fetch: (input: string, init?: RequestInit) => Promise<Response>;
  /** Called when the API refused the break-glass session (the layout re-renders). */
  readonly onSessionEnded: (listener: () => void) => () => void;
  /** Called when a call other than the idle binding's own was refused for the idle timeout; the unsubscribe. */
  readonly onSessionRefused: (
    listener: (reason: SessionRefusal) => void,
  ) => () => void;
  /**
   * Holds every call but the idle binding's own (`/session`, `/session/…`)
   * while `held`, until released or aborted: a covered page polls nothing.
   */
  readonly hold: (held: boolean) => void;
}

/** Options of {@link createSecurityClient}. */
export interface SecurityClientOptions {
  /** The fetch to use (tests pass their own). Default the global `fetch`. */
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
}

/** The methods that change something: they carry the CSRF header. */
const MUTATIONS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Builds the client for `config`. */
export function createSecurityClient(
  config: SecurityUiConfig,
  breakGlass: BreakGlassStore,
  options: SecurityClientOptions = {},
): SecurityClient {
  const raw =
    options.fetch ?? ((input: string, init: RequestInit) => fetch(input, init));
  const listeners = new Set<() => void>();
  const refusals = new Set<(reason: SessionRefusal) => void>();
  /** Resolved when the hold ends; `null` while nothing is held. */
  let held: { promise: Promise<void>; release: () => void } | null = null;
  /** Whether `input` is one of the idle binding's own calls. */
  const isIdleCall = (input: string): boolean => {
    const path = new URL(input, "http://x").pathname;
    const base = new URL(config.apiBase, "http://x").pathname.replace(
      /\/+$/,
      "",
    );
    return path === `${base}/session` || path.startsWith(`${base}/session/`);
  };
  /** Waits while calls are held; rejects when `signal` aborts first. */
  const waitForRelease = async (signal: AbortSignal | null | undefined) => {
    // A release may hold again before this call runs: wait for each hold in turn.
    for (let gate = held; gate !== null; gate = held) {
      const { promise } = gate;
      if (signal == null) {
        await promise;
        continue;
      }
      signal.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        const onAbort = () =>
          reject(
            signal.reason instanceof Error
              ? signal.reason
              : new DOMException("The call was aborted.", "AbortError"),
          );
        signal.addEventListener("abort", onAbort, { once: true });
        void promise.then(() => {
          signal.removeEventListener("abort", onAbort);
          resolve();
        });
      });
    }
  };
  const send = async (
    input: string,
    init: RequestInit = {},
  ): Promise<Response> => {
    const idleCall = isIdleCall(input);
    if (!idleCall) await waitForRelease(init.signal);
    const headers = new Headers(init.headers);
    const method = (init.method ?? "GET").toUpperCase();
    if (MUTATIONS.has(method) && !headers.has(config.csrfHeader))
      headers.set(config.csrfHeader, "1");
    const session = breakGlass.current();
    if (session !== null) headers.set(session.header, session.token);
    let response: Response;
    try {
      response = await raw(input, {
        credentials: "same-origin",
        ...init,
        method,
        headers,
      });
    } catch (cause) {
      throw new ApiError({
        status: 0,
        code: "NETWORK_ERROR",
        title: "The security API could not be reached",
        detail: cause instanceof Error ? cause.message : String(cause),
      });
    }
    if (response.status === 401) {
      const { code } = await errorFromResponse(response);
      if (session !== null && REFUSED_SESSION.has(code)) {
        // The session expired or was refused: forget it. Any other 401 (a
        // step-up, a proxy's own) says nothing about the session.
        breakGlass.clear();
        for (const listener of listeners) listener();
      }
      const refusal = IDLE_REFUSALS[code];
      if (refusal !== undefined && !idleCall) {
        for (const listener of refusals) listener(refusal);
      }
    }
    return response;
  };
  /**
   * Every failed answer becomes an `ApiError`, thrown: except the live
   * stream's (`GET /live`), which @bunnery/client's `sse` reads itself, so a 429
   * (honouring `Retry-After`), a 5xx or a lost connection reconnects and
   * only its `fatalStatuses` end it.
   */
  const failures: ClientMiddleware = async (ctx, next) => {
    if (ctx.key === "GET /live") return next();
    let response: Response;
    try {
      response = await next();
    } catch (error) {
      if (error instanceof NetworkError) {
        throw new ApiError({
          status: 0,
          code: "NETWORK_ERROR",
          title: "The security API could not be reached",
        });
      }
      throw error;
    }
    if (!response.ok && response.status !== 304)
      throw await errorFromResponse(response);
    return response;
  };
  const client = createClient<Routes>({
    baseUrl: config.apiBase,
    manifest,
    fetch: async (request) => {
      const init: RequestInit = {
        method: request.method,
        headers: request.headers,
        signal: request.signal,
      };
      if (request.method !== "GET" && request.method !== "HEAD") {
        const body = await request.text();
        if (body !== "") init.body = body;
      }
      return await send(request.url, init);
    },
    middleware: [failures],
    retry: false,
    timeout: false,
  });
  return Object.freeze({
    client,
    base: config.apiBase,
    breakGlass,
    fetch: send,
    onSessionEnded: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onSessionRefused: (listener: (reason: SessionRefusal) => void) => {
      refusals.add(listener);
      return () => refusals.delete(listener);
    },
    hold: (hold: boolean) => {
      if (hold && held === null) {
        let release = () => {};
        const promise = new Promise<void>((resolve) => {
          release = resolve;
        });
        held = { promise, release };
      } else if (!hold && held !== null) {
        const { release } = held;
        held = null;
        release();
      }
    },
  });
}

/** The data of a call's successful answers (a union when it has several, as `200 | 202`). */
export type DataOf<R> = R extends { ok: true; data: infer D } ? D : never;

/** What {@link dataOf} reads of a call's result: its data, or the response that failed. */
export type CallResult<TData> =
  | { readonly ok: true; readonly data: TData }
  | { readonly ok: false; readonly response?: Response };

/** A call's data, its failure thrown as an `ApiError` (the middleware already threw for a problem). */
export async function dataOf<R extends CallResult<TData>, TData = DataOf<R>>(
  call: Promise<R>,
): Promise<NoInfer<TData>> {
  const result: CallResult<TData> = await call;
  if (result.ok) return result.data;
  const response = result.response;
  if (response === undefined) {
    throw new ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      title: "The security API could not be reached",
    });
  }
  throw await errorFromResponse(response);
}
