/**
 * The step-up notice: while an action waits for the host's step-up page
 * (`stepUp.ts`), says in plain words what is happening, and when the
 * window was blocked, closed early or refused, offers to open it again or
 * to cancel. One per app, in `AppProviders`; it is a modal dialog so it
 * stays usable above a dialog that started the action.
 *
 * During a break-glass session the host's page cannot confirm the account
 * (only its sign-in does, for its first five minutes), so the notice also
 * offers to end the session and sign in again.
 */
import type { BreakGlassStore } from "../session/breakGlass";
import type { StepUpPhase } from "../stepUp";
import { useRef, useSyncExternalStore } from "react";
import { Button } from "../../kit/components/Button";
import { Dialog } from "../../kit/components/Dialog";
import { stepUpPrompt, watchStepUp } from "../stepUp";

/** What the notice says in each phase, and its open button's label. */
const COPY: Record<StepUpPhase, { message: string; open: string }> = {
  waiting: {
    message: "Confirm it's you in the window that opened.",
    open: "Reopen the window",
  },
  blocked: {
    message:
      "Your browser blocked the confirmation window. Allow pop-ups for this site, or open it yourself.",
    open: "Open confirmation window",
  },
  closed: {
    message: "The confirmation window was closed before you confirmed.",
    open: "Reopen the window",
  },
  refused: {
    message: "That confirmation didn't go through. Try again.",
    open: "Try again",
  },
};

/** Props of {@link StepUpNotice}. */
export interface StepUpNoticeProps {
  /** The break-glass session, offered to be ended while one is held. */
  breakGlass?: Pick<BreakGlassStore, "current" | "clear">;
  /** Called once it is ended: the app asks who is signed in again. */
  onBreakGlassEnded?: () => void;
}

/** See the module's description. */
export function StepUpNotice({
  breakGlass,
  onBreakGlassEnded,
}: StepUpNoticeProps = {}) {
  const prompt = useSyncExternalStore(watchStepUp, stepUpPrompt, () => null);
  const openRef = useRef<HTMLButtonElement>(null);
  if (prompt === null) return null;
  const copy = COPY[prompt.phase];
  const waiting = prompt.phase === "waiting";
  const held = breakGlass !== undefined && breakGlass.current() !== null;
  const endSession = () => {
    prompt.cancel();
    breakGlass?.clear();
    onBreakGlassEnded?.();
  };
  return (
    <Dialog
      open
      onClose={prompt.cancel}
      title="Confirm it's you"
      size="sm"
      role={waiting ? "dialog" : "alertdialog"}
      closeOnBackdrop={false}
      initialFocusRef={openRef}
      footer={
        <>
          <Button
            variant="ghost"
            onClick={prompt.cancel}
            data-testid="step-up-cancel"
          >
            Cancel
          </Button>
          {held && (
            <Button
              onClick={endSession}
              data-testid="step-up-end-break-glass"
            >
              End break-glass session
            </Button>
          )}
          <Button
            ref={openRef}
            variant={waiting ? "secondary" : "primary"}
            onClick={prompt.open}
            data-testid="step-up-open"
          >
            {copy.open}
          </Button>
        </>
      }
    >
      <p
        className="step-up-notice"
        data-testid="step-up-notice"
        data-phase={prompt.phase}
        aria-live="polite"
      >
        {copy.message}
      </p>
      {held && (
        <p className="step-up-notice">
          A break-glass sign-in confirms changes for 5 minutes. To make this
          one, end the session and sign in again.
        </p>
      )}
    </Dialog>
  );
}
