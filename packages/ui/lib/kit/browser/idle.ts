/**
 * The idle timeout's shapes, browser-safe (types only, nothing runs): what
 * @bunnery/security's session routes say about the caller's session, the
 * four calls the idle tracker runs on, and the binding of those calls to
 * the control plane's routes. The kit imports no domain package, so these
 * mirror @bunnery/security's `SessionStateDto` structurally rather than
 * import it. `@bunnery/ui/idle/embed` and `/idle/mount` name them.
 */

/** What a person did that counts as activity, as the browser sees it (`write` is the server's to see). */
export type IdleActivityKind =
  "pointer" | "keyboard" | "scroll" | "navigation" | "read" | "write";

/** What the browser reports: its own kinds, and `confirm`, which is "Stay signed in". */
export type IdleReportKind = Exclude<IdleActivityKind, "write"> | "confirm";

/** One thing that unlocks a locked session. */
export type IdleUnlockFactor = "password" | "totp";

/** What unlocks a locked session: one factor, or both. */
export type IdleUnlockWith = IdleUnlockFactor | "password+totp";

/** The idle timeout as it applies to the caller now. */
export interface IdleSession {
  /** Whether the session is open or locked. */
  readonly state: "active" | "locked";
  /** How long until the session ends without activity, ms, when this was answered. */
  readonly remainingMs: number;
  /** How long before the end the popup shows, ms. */
  readonly warnBeforeMs: number;
  /** What counts as activity. */
  readonly activity: readonly IdleActivityKind[];
  /** What happens at the end: signed out, or the screen locks. */
  readonly onExpire: "logout" | "lock";
  /** What unlocks a locked session. */
  readonly unlockWith: IdleUnlockWith;
}

/**
 * One answer from the server, already sorted by the UI's binding:
 *
 * - `session`: the caller's session (`200`); `idle` is `null` when no idle
 *   timeout applies to them.
 * - `refused`: the session was refused (`401 session_expired` is `"expired"`,
 *   `401 session_locked` is `"locked"`).
 * - `failed`: an unlock did not match (`422 unlock_failed`), with the tries
 *   left before the session is signed out.
 *
 * Anything else (a network failure, a `5xx`) is thrown, and read as "could
 * not reach the server".
 */
export type IdleAnswer =
  | {
      readonly kind: "session";
      /** Who is signed in: a different person since the last answer starts the UI afresh. */
      readonly operatorId: string;
      /** The idle timeout, or `null` when none applies. */
      readonly idle: IdleSession | null;
    }
  | { readonly kind: "refused"; readonly reason: "expired" | "locked" }
  | { readonly kind: "failed"; readonly attemptsLeft: number };

/** What the person typed to unlock. */
export interface IdleUnlockInput {
  /** Their password, when the setting asks for it. */
  readonly password?: string;
  /** Their authenticator's current code, when the setting asks for it. */
  readonly code?: string;
}

/** What a call may be given: an abort signal, so an unmounted tracker leaves no request open. */
export interface IdleCallOptions {
  /** Aborted when the tracker stops. */
  readonly signal: AbortSignal;
}

/**
 * The four calls a UI supplies: the @bunnery/security binding is
 * `GET /session`, `POST /session/activity`, `POST /session/unlock` and
 * `POST /session/end`.
 */
export interface IdleSessionCalls {
  /** The caller's session. Asking never extends it. */
  state: (options: IdleCallOptions) => Promise<IdleAnswer>;
  /** Reports what the person did since the last report; `confirm` is "Stay signed in". */
  activity: (
    kinds: readonly IdleReportKind[],
    options: IdleCallOptions,
  ) => Promise<IdleAnswer>;
  /** Unlocks a locked session with what the person typed. */
  unlock: (
    input: IdleUnlockInput,
    options: IdleCallOptions,
  ) => Promise<IdleAnswer>;
  /** Signs the person out, the host's own sign-in included, and clears its cookies. */
  end: (options: IdleCallOptions) => Promise<void>;
}

/** What sends a request: the page's `fetch`, or the host's. */
export type SessionFetch = (
  input: string,
  init: RequestInit,
) => Promise<Response>;

/** Options of {@link controlPlaneSessionCalls}. */
export interface ControlPlaneSessionCallsOptions {
  /** The control plane API's base URL (`createSecurityApi`'s `basePath`, or an origin-qualified URL). */
  apiBase: string;
  /** What sends each request. Default: the page's `fetch`, looked up per call. */
  fetch?: SessionFetch;
  /** The CSRF header every `POST` carries, with the value `1`. Default: @bunnery/security's, `"x-bun-security-csrf"`. */
  csrfHeader?: string;
}

/** The binding: the four calls, and what the answers showed of the timeout. */
export interface ControlPlaneSessionCalls extends IdleSessionCalls {
  /** The timeout's length as the last answer with one said (`idle.timeoutMs`), ms; `null` before one. */
  timeoutMs: () => number | null;
}
