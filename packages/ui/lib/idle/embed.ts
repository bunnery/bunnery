/**
 * `@bunnery/ui/idle/embed`'s types: @bunnery/security's idle timeout as a
 * React component for a host's own React 19 app, rendered by the host's
 * React rather than a bundled copy (bunnery/bunnery#1219). The runtime is
 * the TSX source `app/idle/embed.ts`, which the host's bundler builds; this
 * file only declares it. It needs the optional peers `react` and
 * `react-dom` (19), which no other entry does. Link
 * `@bunnery/ui/idle/mount.css` for its screens, as for the mount.
 */
import type { ReactNode } from "react";
import type {
  ControlPlaneSessionCalls,
  ControlPlaneSessionCallsOptions,
} from "../kit/browser/idle";
import type { IdleHostActivity, IdleMountOptions, IdleRefusal } from "./mount";

/**
 * What {@link IdleTimeout} takes: the mount's options
 * ({@link IdleMountOptions}), and the app it covers as its children.
 * `apiBase`, the transport (`fetch`, `headers`, `credentials`,
 * `encryptor`, `csrfHeader`), `brand`, `idleText`, `container` and the
 * language's `fallbackLocale`, `locales` and `messages` are read once, when
 * it mounts (give it a new `key` to change them); `theme`, `themeSource`,
 * `who`, `hideQuery`, `queryClient` and every callback (`localeSource`
 * among them) are read on each render, and a new `locale` switches the
 * language as the mount's `setLocale()` does.
 */
export interface IdleTimeoutProps extends IdleMountOptions {
  /** The app the timeout covers: rendered from the first answer that shows it, and kept (out of the document) while locked. */
  children?: ReactNode;
  /**
   * Your app's TanStack Query client (the one in its `QueryClientProvider`).
   * Its queries are reset (`resetQueries()`: the cached data dropped, the
   * shown ones asked afresh) after signing out and when another person
   * signed in meanwhile, so nothing cached for the last person is shown to
   * the next. Read on each render. Cancelling and refetching while the page
   * is covered stays `onCoveredChange`'s. Default: none.
   */
  queryClient?: { resetQueries: () => Promise<void> | void };
}

/** What {@link useIdleTimeout} gives a component inside {@link IdleTimeout}. */
export interface IdleTimeoutHandle {
  /** Whether the page is covered now (before the first answer, locked or signed out); the component re-renders when it changes. */
  covered: boolean;
  /** Reports an activity the page cannot see itself ({@link IdleHostActivity}). */
  report: (kind: IdleHostActivity) => void;
  /** The host's own API refused the session for the timeout: the page is covered and the server asked at once. */
  refused: (reason: IdleRefusal) => void;
  /** Signs out now: the session ends and the signed-out screen shows. */
  signOut: () => void;
}

/**
 * Covers `children` with @bunnery/security's idle timeout: the warning
 * popup, the lock screen (the field the session's `unlockWith` names, the
 * tries left) and the signed-out screen, rendered in a
 * `<div data-bun-ui="idle">` appended to `container` (default `<body>`),
 * which `mount.css` styles. While the page is covered, `children` are kept
 * rendered but out of the document. It asks `GET /session` when it mounts.
 *
 * @throws A `TypeError` when it first renders, for a missing `apiBase`, a bad `fetch`, `encryptor`, `csrfHeader` or `queryClient`, a bad `brand` or `idleText`, or a language option of the wrong shape; and when a new `locale` is neither `"auto"` nor a tag.
 */
export declare function IdleTimeout(props: IdleTimeoutProps): ReactNode;

/** The handle of the nearest {@link IdleTimeout}; `null` outside one. */
export declare function useIdleTimeout(): IdleTimeoutHandle | null;

/**
 * The idle tracker's four calls over @bunnery/security's control-plane
 * session routes under `apiBase`, for a host that runs its own tracker or
 * checks the session itself: refusals, a wrong unlock and "no idle timeout
 * here" (a `404`, any other `401`) are answers; anything else is thrown.
 */
export declare function controlPlaneSessionCalls(
  options: ControlPlaneSessionCallsOptions,
): ControlPlaneSessionCalls;

/** The `BroadcastChannel` name the tabs of one control plane share (the security UI's included). */
export declare function idleChannelName(apiBase: string): string;

/** @bunnery/security's CSRF header, the default of `csrfHeader`. */
export declare const DEFAULT_SESSION_CSRF_HEADER: "x-bun-security-csrf";

export type {
  ControlPlaneSessionCalls,
  ControlPlaneSessionCallsOptions,
  IdleActivityKind,
  IdleAnswer,
  IdleCallOptions,
  IdleReportKind,
  IdleSession,
  IdleSessionCalls,
  IdleUnlockFactor,
  IdleUnlockInput,
  IdleUnlockWith,
  SessionFetch,
} from "../kit/browser/idle";
export type { UiIdleText } from "../kit/browser/idleText";
export type { UiBrand } from "../kit/browser/shared";
export type {
  HostColorScheme,
  MountElement,
  MountTheme,
} from "../kit/browser/mount";
export type {
  IdleHostActivity,
  IdleMountOptions,
  IdleRefusal,
  IdleUiMessageKey,
  IdleUiText,
} from "./mount";
