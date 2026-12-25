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
import { useText } from "../../kit/i18n";
import { stepUpPrompt, watchStepUp } from "../stepUp";
import { STEP_UP_NOTICE_TEXT } from "./stepUpNoticeText";

/** The message keys of what the notice says in each phase, and of its open button's label. */
const COPY = {
  waiting: { message: "waiting", open: "reopen" },
  blocked: { message: "blocked", open: "open" },
  closed: { message: "closed", open: "reopen" },
  refused: { message: "refused", open: "tryAgain" },
} as const satisfies Record<
  StepUpPhase,
  {
    message: keyof typeof STEP_UP_NOTICE_TEXT.messages;
    open: keyof typeof STEP_UP_NOTICE_TEXT.messages;
  }
>;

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
  const t = useText(STEP_UP_NOTICE_TEXT);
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
      title={t("title")}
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
            {t("cancel")}
          </Button>
          {held && (
            <Button
              onClick={endSession}
              data-testid="step-up-end-break-glass"
            >
              {t("endBreakGlass")}
            </Button>
          )}
          <Button
            ref={openRef}
            variant={waiting ? "secondary" : "primary"}
            onClick={prompt.open}
            data-testid="step-up-open"
          >
            {t(copy.open)}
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
        {t(copy.message)}
      </p>
      {held && <p className="step-up-notice">{t("breakGlass")}</p>}
    </Dialog>
  );
}
