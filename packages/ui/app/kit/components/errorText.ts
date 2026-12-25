/**
 * The words the kit's error views share (`ErrorView`, `ProblemBanner`); a
 * problem's own title, detail and code are shown as the API sent them.
 */
import { defineMessages } from "../i18n/define";

/** See the module's description. */
export const ERROR_TEXT = defineMessages("kit.error", {
  /** The heading when neither the screen nor the API gave one. */
  title: "Something went wrong",
  /** After the problem's code: the HTTP status it came with. */
  status: "HTTP {status}",
  /** The name of the list of the problem's context values. */
  context: "Context",
  /** The button that tries the request again. */
  retry: "Retry",
  /** The button that hides the problem. */
  dismiss: "Dismiss",
});
