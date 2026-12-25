/** The publish dialog's text: publishing a scope's draft, or rolling the scope back to a version. */
import { defineMessages } from "../../../kit/i18n";

/** The publish dialog's messages. */
export const LISTS_PUBLISH_TEXT = defineMessages("security.listsPublish", {
  /** The title when publishing; `scope` is the scope's label (`Global`, `Service checkout`). */
  publishTitle: "Publish the draft of {scope}?",
  /** The title when rolling back; `scope` is the scope's label, `number` the version's number. */
  rollbackTitle: "Roll {scope} back to version {number}?",
  /** The description; `summary` is what the change does, in a sentence, and `scope` the scope's label. */
  description: "{summary} Every service under {scope} gets it.",
  /** The confirm button when publishing. */
  publish: "Publish",
  /** The confirm button when rolling back. */
  rollback: "Roll back",
  /** The confirm button while publishing. */
  publishing: "Publishing…",
  /** The confirm button while rolling back. */
  rollingBack: "Rolling back…",
  /** The typed confirmation's label for a dangerous change; `<code>` wraps `scope`, the scope's id to type. */
  typeToConfirm:
    "This change is dangerous: type <code>{scope}</code> to publish it",
  /** The message field's label. */
  message: "Message",
  /** The message field's hint. */
  messageHint: "Optional: why, for the version history.",
  /** The message field's example placeholder. */
  messagePlaceholder: "e.g. Block the scanner range seen on 18 Nov",
  /** The impact estimate's button. */
  estimate: "Estimate impact",
  /** The impact estimate's button while it runs. */
  estimating: "Estimating…",
  /** The banner's title when the estimate failed. */
  estimateFailed: "Could not estimate the impact",
});
