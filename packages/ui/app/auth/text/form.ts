/** The words every form shares: its working state, a limit's wait, a resend. */
import { defineMessages } from "../../kit/i18n/define";

export const formText = defineMessages("auth.form", {
  /** A submit button's words while its request runs. */
  working: "Working…",
  /** A submit button's words while a rate limit runs out; `seconds` counts down. */
  wait: "Wait {seconds, plural, one {# second} other {# seconds}}",
  /** The button that sends an e-mailed link again. */
  sendAgain: "Send again",
  /** Announced once it was sent again. */
  sentAgain: "Sent. Check your inbox.",
});
