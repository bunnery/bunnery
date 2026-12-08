/**
 * The step-up handler's HTTP routes, as the step-up page calls them (#937):
 * `GET <endpoint>/state`, `POST <endpoint>/password` and
 * `POST <endpoint>/totp`, JSON in and out, same-origin with the browser's
 * cookies. A failure is the handler's problem (`application/problem+json`,
 * its `code`), thrown as a {@link StepUpFailure}. @bunnery/auth's `stepUpHandler`
 * serves these routes; this module knows only the HTTP contract, so @bunnery/ui
 * takes no @bunnery/auth or better-auth dependency.
 */

/** Who is stepping up, and which second factors the handler can verify (`GET /state`). */
export interface StepUpState {
  /** The signed-in user. */
  user: {
    /** The user's id. */
    id: string;
    /** The e-mail address the password is checked for. */
    email: string;
    /** The user's name. */
    name: string;
  };
  /** Whether the user has two-factor sign-in on: the password is then followed by a code. */
  twoFactor: boolean;
  /** The second factors the handler can verify for the user (`"totp"`); `[]` without two-factor. */
  methods: string[];
}

/** What a right password leads to: a code next, or done (no two-factor). */
export type StepUpPasswordResult =
  | {
      /** The second factor asked next. */
      next: "totp";
      /** The second factors on offer. */
      methods: string[];
    }
  | {
      /** Done: the session the password made is the browser's now. */
      ok: true;
    };

/** A refused or failed call: the handler's problem, or no answer at all (`status` `0`). */
export class StepUpFailure extends Error {
  /** The HTTP status, `0` when the request got no answer. */
  readonly status: number;
  /** The problem's `code` (`"INVALID_CODE"`), or `null` when it carried none. */
  readonly code: string | null;
  /** `Retry-After` in seconds, when the answer carried one. */
  readonly retryAfterSeconds: number | null;

  constructor(
    message: string,
    status: number,
    code: string | null,
    retryAfterSeconds: number | null,
  ) {
    super(message);
    this.name = "StepUpFailure";
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** `Retry-After` in seconds: a number of seconds or an HTTP date; `null` without one. */
function retryAfterOf(response: Response, now: number): number | null {
  const header = response.headers.get("retry-after");
  if (header === null || header.trim() === "") return null;
  if (/^\d+$/.test(header.trim())) return Number(header.trim());
  const at = Date.parse(header);
  return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - now) / 1000));
}

/** The calls the step-up page makes. */
export interface StepUpClient {
  /** `GET /state`. */
  state: (signal?: AbortSignal) => Promise<StepUpState>;
  /** `POST /password` with `{ password }`. */
  password: (
    password: string,
    signal?: AbortSignal,
  ) => Promise<StepUpPasswordResult>;
  /** `POST /totp` with `{ code }`. */
  totp: (code: string, signal?: AbortSignal) => Promise<{ ok: true }>;
}

/** The fetch the client calls (tests pass their own). */
export type StepUpFetch = (
  input: string,
  init: RequestInit,
) => Promise<Response>;

/** The handler at `endpoint` (a same-origin base path), over `fetchImpl` (default the global `fetch`). */
export function stepUpClient(
  endpoint: string,
  fetchImpl: StepUpFetch = (input, init) => fetch(input, init),
): StepUpClient {
  // A function, not a generic arrow: `<T>(` reads as JSX to a TSX scanner
  // (`__tests__/harness/domLeak.test.ts`).
  async function call<T>(
    method: "GET" | "POST",
    path: string,
    body: unknown,
    signal: AbortSignal | undefined,
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetchImpl(`${endpoint}${path}`, {
        method,
        credentials: "same-origin",
        headers:
          body === undefined
            ? { accept: "application/json" }
            : {
                accept: "application/json",
                "content-type": "application/json",
              },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        ...(signal === undefined ? {} : { signal }),
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new StepUpFailure(
        "no answer from the step-up handler",
        0,
        null,
        null,
      );
    }
    let parsed: unknown = null;
    try {
      parsed = await response.json();
    } catch {
      // Not JSON: a proxy's error page, say.
    }
    if (!response.ok) {
      const code =
        typeof parsed === "object" &&
        parsed !== null &&
        typeof (parsed as { code?: unknown }).code === "string"
          ? (parsed as { code: string }).code
          : null;
      throw new StepUpFailure(
        `the step-up handler answered ${response.status}${code === null ? "" : ` ${code}`}`,
        response.status,
        code,
        retryAfterOf(response, Date.now()),
      );
    }
    if (typeof parsed !== "object" || parsed === null) {
      throw new StepUpFailure(
        "the step-up handler answered without JSON",
        response.status,
        null,
        null,
      );
    }
    return parsed as T;
  }
  return {
    state: (signal) => call<StepUpState>("GET", "/state", undefined, signal),
    password: (password, signal) =>
      call<StepUpPasswordResult>("POST", "/password", { password }, signal),
    totp: (code, signal) =>
      call<{ ok: true }>("POST", "/totp", { code }, signal),
  };
}
