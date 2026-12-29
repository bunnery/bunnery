/**
 * "Confirm it's you" (`/confirm`): which page a person sees, decided in one
 * place. With a `returnTo` the page is in place of the one that sent the
 * person (an account page whose change needs a recent sign-in), and goes
 * back there when done; without, it is a popup another window opened (a
 * step-up's `challenge`), and tells that window. A single page in a host's
 * layout (`ConfirmIdentity`) is always in place. It confirms with the
 * step-up handler (password, then an authenticator's code) when `stepUp`
 * names one and the account has a password; otherwise it offers to sign in
 * again, which makes a fresh session too.
 */
import type { AuthUiConfig } from "../../lib/auth/browser/config";

/** Where the page is open: in place of another page, or as a popup. */
export type ConfirmMode = "inline" | "popup";

/** What the page shows. */
export type ConfirmView = "checking" | "stepUp" | "signInAgain" | "noPassword";

/** What the page has read: who is signed in, and whether their account has a password. */
export interface ConfirmCheck {
  /** Whether a session was read; `null` while unknown (still reading, or the read failed). */
  readonly signedIn: boolean | null;
  /** Whether the account has a password (a `credential` account); `null` while unknown. */
  readonly password: boolean | null;
}

/**
 * The mode for the kept `returnTo` (checked, or `null` without one): a page
 * of the full UI without one is a popup; a single page in a host's layout is
 * always in place.
 */
export function confirmModeOf(
  kept: string | null,
  single = false,
): ConfirmMode {
  return kept === null && !single ? "popup" : "inline";
}

/**
 * The view, once `done` (the check settled). An unknown answer goes to the
 * step-up page when there is one, which reads the session itself and says
 * what is wrong.
 */
export function confirmViewOf(
  config: AuthUiConfig,
  check: ConfirmCheck,
  done: boolean,
): ConfirmView {
  if (!done) return "checking";
  if ((config.stepUp ?? null) === null) return "signInAgain";
  if (check.signedIn === false) return "signInAgain";
  if (check.password === false) return "noPassword";
  return "stepUp";
}

/** Whether a change that answered `code` sends the person to "Confirm it's you" (else to sign in again). */
export function confirmsFor(config: AuthUiConfig, code: string): boolean {
  return code === "SESSION_NOT_FRESH" && (config.stepUp ?? null) !== null;
}

/** Codes better-auth answers for a change that needs a recent sign-in. */
const NEEDS_FRESH = new Set(["SESSION_NOT_FRESH", "SESSION_EXPIRED"]);

/** Whether a change that answered `code` needs a recent sign-in (to confirm it's you, or to sign in again). */
export function needsFresh(code: string | null | undefined): boolean {
  return code != null && NEEDS_FRESH.has(code);
}
