/**
 * `@bunnery/ui/idle/embed` (bunnery/bunnery#1219): the idle timeout for a
 * host's own React 19 app, as source its bundler builds with the host's
 * React (`react` and `react-dom` are optional peers of this entry alone).
 * The prebuilt `/idle/mount` is the same core with React bundled in. No
 * stylesheet and nothing run at load; the host links
 * `@bunnery/ui/idle/mount.css`. Its types are `lib/idle/embed.ts`'s.
 */
export { useIdleTimeout } from "./context";
export { IdleTimeout } from "./IdleTimeout";
export {
  controlPlaneSessionCalls,
  DEFAULT_SESSION_CSRF_HEADER,
  idleChannelName,
} from "../kit/idle/sessionCalls";
export type {
  IdleTimeoutHandle,
  IdleTimeoutProps,
} from "../../lib/idle/embed.ts";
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
} from "../../lib/kit/browser/idle.ts";
export type { UiIdleText } from "../../lib/kit/browser/idleText.ts";
export type {
  HostColorScheme,
  MountElement,
  MountTheme,
} from "../../lib/kit/browser/mount.ts";
export type {
  IdleHostActivity,
  IdleMountOptions,
  IdleRefusal,
  IdleUiMessageKey,
  IdleUiText,
} from "../../lib/idle/mount.ts";
