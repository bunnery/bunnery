/**
 * The step-up notice: while an action waits for the host's step-up page
 * (`stepUp.ts`), says in plain words what is happening, and when the
 * window was blocked, closed early or refused, offers to open it again or
 * to cancel. One per app, in `AppProviders`; it is a modal dialog so it
 * stays usable above a dialog that started the action.
 */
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

/** See the module's description. */
export function StepUpNotice() {
  const prompt = useSyncExternalStore(watchStepUp, stepUpPrompt, () => null);
  const openRef = useRef<HTMLButtonElement>(null);
  if (prompt === null) return null;
  const copy = COPY[prompt.phase];
  const waiting = prompt.phase === "waiting";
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
    </Dialog>
  );
}
