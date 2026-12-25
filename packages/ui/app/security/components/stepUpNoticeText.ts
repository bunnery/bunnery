/** The step-up notice's words (`StepUpNotice.tsx`), and the error a step-up that did not go through fails its action with (`stepUp.ts`). */
import { defineMessages } from "../../kit/i18n";

/** The step-up notice's messages. */
export const STEP_UP_NOTICE_TEXT = defineMessages("security.stepUpNotice", {
  /** The notice's title. */
  title: "Confirm it's you",
  /** While the confirmation window is open. */
  waiting: "Confirm it's you in the window that opened.",
  /** When the browser blocked the confirmation window. */
  blocked:
    "Your browser blocked the confirmation window. Allow pop-ups for this site, or open it yourself.",
  /** When the confirmation window was closed before confirming. */
  closed: "The confirmation window was closed before you confirmed.",
  /** When the confirmation was refused. */
  refused: "That confirmation didn't go through. Try again.",
  /** The button that opens the confirmation window again. */
  reopen: "Reopen the window",
  /** The button that opens the confirmation window the browser blocked. */
  open: "Open confirmation window",
  /** The button that starts the confirmation again after a refusal. */
  tryAgain: "Try again",
  /** The button that gives up on the action. */
  cancel: "Cancel",
  /** The button that ends a break-glass session, so the operator can sign in again. */
  endBreakGlass: "End break-glass session",
  /** Why a break-glass session cannot confirm the change here. */
  breakGlass:
    "A break-glass sign-in confirms changes for 5 minutes. To make this one, end the session and sign in again.",
  /** The title of the error an action fails with when the step-up did not go through. */
  notConfirmed: "Not confirmed",
  /** The error's detail when the confirmation window said yes but the API still asked for one. */
  notConfirmedRetried:
    "Your confirmation didn't go through, so nothing was changed. Try again.",
  /** The error's detail when the step-up was given up or refused. */
  notConfirmedDetail:
    "This action needs you to confirm it's you, and it wasn't confirmed, so nothing was changed.",
});
