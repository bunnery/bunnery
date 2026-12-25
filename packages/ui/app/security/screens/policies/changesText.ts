/** How a policy change reads, shared by the editor's draft changes, the draft's effect on each service and the versions' comparison. */
import { defineMessages } from "../../../kit/i18n";

/** One change between two policies, after its path. */
export const POLICY_CHANGES_TEXT = defineMessages("security.policyChanges", {
  /** A value the newer policy adds; `value` is the value as JSON. */
  added: "added {value}",
  /** A value the newer policy removes; `value` is the old value as JSON. */
  removed: "removed (was {value})",
  /** A value the newer policy changes; `before` and `after` are the values as JSON. */
  changed: "{before} → {after}",
});
