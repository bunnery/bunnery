/**
 * The idle tracker's four calls over @bunnery/security's control-plane
 * session routes, for a page that has no security UI client of its own
 * (`mountIdleTimeout`, `@bunnery/ui/idle/mount`): `GET /session`,
 * `POST /session/activity`, `POST /session/unlock` and `POST /session/end`
 * under the API's `basePath`, sent through the page's `fetch` (or the
 * host's, an encrypting one included).
 *
 * Each answer is sorted as the security UI's binding sorts it
 * (`app/security/session/idleCalls.ts`):
 *
 * - `401 session_expired` and `session_locked` are refusals; `422
 *   unlock_failed` is a wrong unlock, with the tries left.
 * - An API without the routes (`404`) or a caller who is not signed in at
 *   all (any other `401`) is a session with no idle timeout: the host's page
 *   shows, and its own sign-in deals with it.
 * - Anything else (a network failure, a `5xx`) is thrown, which the tracker
 *   reads as "could not reach the server" and retries.
 *
 * Browser-safe, no React; nothing runs at load.
 */
import type {
  ControlPlaneSessionCalls,
  ControlPlaneSessionCallsOptions,
  SessionFetch,
} from "../../../lib/kit/browser/idle.ts";
import type { IdleAnswer, IdleSession, IdleUnlockInput } from "./types";

export type {
  ControlPlaneSessionCalls,
  ControlPlaneSessionCallsOptions,
  SessionFetch,
};

/** @bunnery/security's CSRF header, the default of `csrfHeader`. */
export const DEFAULT_SESSION_CSRF_HEADER = "x-bun-security-csrf";

/**
 * The `BroadcastChannel` the tabs of one control plane's pages tell each
 * other on: the security UI's and an idle mount's over the same API share
 * it, so activity in either keeps both open and a lock reaches both.
 */
export function idleChannelName(apiBase: string): string {
  return `bun-ui:security:idle:${apiBase}`;
}

/** A JSON object, or `null` for a body that is not one. */
async function jsonObject(
  response: Response,
): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await response.json();
    return typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Whether `value` reads as the session routes' `idle` object. */
function isIdleSession(value: unknown): value is IdleSession {
  if (typeof value !== "object" || value === null) return false;
  const idle = value as Record<string, unknown>;
  return (
    (idle.state === "active" || idle.state === "locked") &&
    typeof idle.remainingMs === "number" &&
    typeof idle.warnBeforeMs === "number" &&
    Array.isArray(idle.activity) &&
    (idle.onExpire === "logout" || idle.onExpire === "lock") &&
    typeof idle.unlockWith === "string"
  );
}

/** The four calls over the control plane's session routes under `apiBase`. */
export function controlPlaneSessionCalls(
  options: ControlPlaneSessionCallsOptions,
): ControlPlaneSessionCalls {
  const base = options.apiBase.replace(/\/+$/, "");
  const send: SessionFetch =
    options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const csrfHeader = options.csrfHeader ?? DEFAULT_SESSION_CSRF_HEADER;
  let timeoutMs: number | null = null;

  /** Sends one call and sorts its answer. */
  const call = async (
    method: "GET" | "POST",
    path: string,
    signal: AbortSignal,
    body?: Record<string, unknown>,
  ): Promise<{ response: Response; json: Record<string, unknown> | null }> => {
    const headers: Record<string, string> = { accept: "application/json" };
    if (method === "POST") headers[csrfHeader] = "1";
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await send(`${base}${path}`, {
      method,
      headers,
      credentials: "same-origin",
      signal,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return {
      response,
      json: response.status === 204 ? null : await jsonObject(response),
    };
  };

  /** A session answer, a refusal, a wrong unlock, or "no idle timeout here"; anything else is thrown. */
  const answer = async (
    method: "GET" | "POST",
    path: string,
    signal: AbortSignal,
    body?: Record<string, unknown>,
  ): Promise<IdleAnswer> => {
    const { response, json } = await call(method, path, signal, body);
    const code = typeof json?.code === "string" ? json.code : null;
    if (response.ok) {
      const idle = json?.idle;
      if (
        typeof json?.operatorId !== "string" ||
        !(idle === null || isIdleSession(idle))
      )
        throw new Error(
          `the session answer from ${base}${path} is not one the idle timeout reads`,
        );
      const length: unknown =
        idle === null ? undefined : Reflect.get(idle, "timeoutMs");
      if (typeof length === "number") timeoutMs = length;
      return { kind: "session", operatorId: json.operatorId, idle };
    }
    if (response.status === 401 && code === "session_expired")
      return { kind: "refused", reason: "expired" };
    if (response.status === 401 && code === "session_locked")
      return { kind: "refused", reason: "locked" };
    if (response.status === 422 && code === "unlock_failed") {
      const left = json?.attemptsLeft;
      return {
        kind: "failed",
        attemptsLeft: typeof left === "number" ? left : 0,
      };
    }
    // No idle routes (an older API), or nobody signed in: no idle timeout here.
    if (response.status === 404 || response.status === 401)
      return { kind: "session", operatorId: "", idle: null };
    throw new Error(
      `the session call to ${base}${path} failed with ${response.status}${code === null ? "" : ` ${code}`}`,
    );
  };

  return {
    timeoutMs: () => timeoutMs,
    state: ({ signal }) => answer("GET", "/session", signal),
    activity: (kinds, { signal }) =>
      answer("POST", "/session/activity", signal, { kinds: [...kinds] }),
    unlock: (input: IdleUnlockInput, { signal }) =>
      answer("POST", "/session/unlock", signal, {
        ...(input.password === undefined ? {} : { password: input.password }),
        ...(input.code === undefined ? {} : { code: input.code }),
      }),
    end: async ({ signal }) => {
      const { response } = await call("POST", "/session/end", signal);
      // Already signed out, or an API without the route: nothing left to end.
      if (response.ok || response.status === 401 || response.status === 404)
        return;
      throw new Error(
        `signing out at ${base}/session/end failed with ${response.status}`,
      );
    },
  };
}
