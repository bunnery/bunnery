/** The error block's text, in a module of its own: the runners' screens show the block too. */
import { defineMessages } from "../../../kit/i18n";

/** A serialised error's messages. */
export const ERROR_DETAILS_TEXT = defineMessages("jobs.jobErrorDetails", {
  /** The block's name, read by screen readers, when the screen gives none. */
  label: "Error",
  /** The error's code; `code` is the code as the error has it. */
  code: "code {code}",
  /** The extra data tree's name; `name` is the error's name. */
  data: "{name} data",
  /** The cause list's name, read by screen readers. */
  causes: "Causes",
  /** The marker before each cause. */
  causedBy: "Caused by",
});
