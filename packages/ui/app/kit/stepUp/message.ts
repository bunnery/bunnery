/**
 * The message a step-up page posts to the window that opened it, and how it
 * posts it: `{ type: "bun-security:step-up", ok }`, at the page's own origin
 * only. The security UI's opener listens for it; the sign-in pages'
 * `/confirm` page posts the same, so either page can be a step-up's
 * `challenge`.
 */

/** The message's `type`. */
export const STEP_UP_MESSAGE_TYPE = "bun-security:step-up";

/** The message a step-up page posts: its outcome. */
export interface StepUpMessage {
  /** Always {@link STEP_UP_MESSAGE_TYPE}. */
  readonly type: typeof STEP_UP_MESSAGE_TYPE;
  /** Whether the step-up succeeded. */
  readonly ok: boolean;
}

/** The window calls a step-up page makes in a popup (tests pass a fake). */
export interface StepUpPageWindow {
  /** The window that opened this one, or `null`. */
  readonly opener: {
    /** Posts the outcome. */
    postMessage: (message: StepUpMessage, targetOrigin: string) => void;
  } | null;
  /** Closes this window. */
  readonly close: () => void;
  /** This page's origin: the only one the outcome is posted to. */
  readonly location: { readonly origin: string };
}

/** Posts the outcome to the opener, if there is one, at this page's origin. */
export function postStepUpOutcome(win: StepUpPageWindow, ok: boolean): void {
  win.opener?.postMessage(
    { type: STEP_UP_MESSAGE_TYPE, ok },
    win.location.origin,
  );
}
