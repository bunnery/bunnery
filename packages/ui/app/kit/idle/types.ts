/**
 * The idle timeout's shapes in the kit: what a UI's server says about the
 * caller's session, and the four calls a UI supplies so the tracker, the
 * popup and the lock screen work over its own API. They live in
 * `lib/kit/browser/idle.ts`, so the published declarations of
 * `@bunnery/ui/idle/embed` can name them.
 */
export type {
  IdleActivityKind,
  IdleReportKind,
  IdleUnlockFactor,
  IdleUnlockWith,
  IdleSession,
  IdleAnswer,
  IdleUnlockInput,
  IdleCallOptions,
  IdleSessionCalls,
} from "../../../lib/kit/browser/idle.ts";
