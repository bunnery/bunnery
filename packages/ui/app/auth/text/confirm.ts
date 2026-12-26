/**
 * The words of "Confirm it's you" (`/confirm`) beside the step-up page's own
 * (the kit's `kit.stepUp`, whose heading, "Go back" and checking label the
 * page shares).
 */
import { defineMessages } from "../../kit/i18n/define";

export const confirmText = defineMessages("auth.confirm", {
  /** In place of a page, when these pages can't confirm with a password: the way on. */
  signInAgainIntro: "To go on, sign in again.",
  /** In place of a page, for an account that signs in without a password. */
  noPassword:
    "This account signs in without a password, so it can't be confirmed here. Sign in again to go on.",
  /** In a window another one opened, when these pages can't confirm with a password. */
  signInAgainPopup:
    "This can't be confirmed here. Close this window and sign in again in the main window.",
  /** In a window another one opened, for an account that signs in without a password. */
  noPasswordPopup:
    "This account signs in without a password, so it can't be confirmed here. Close this window and sign in again in the main window.",
  /** The button that signs out and goes to the sign-in page, coming back after. */
  signInAgain: "Sign in again",
});
