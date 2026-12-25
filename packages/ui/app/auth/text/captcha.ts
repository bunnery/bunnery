/** The words beside a CAPTCHA widget, above a form's button. */
import { defineMessages } from "../../kit/i18n/define";

export const captchaText = defineMessages("auth.captcha", {
  /** The accessible name of the area the CAPTCHA widget is drawn in. */
  label: "Check that you're a person",
  /** Shown above the widget while the form waits for the person to complete it. */
  prompt: "Complete the check below to continue.",
});
