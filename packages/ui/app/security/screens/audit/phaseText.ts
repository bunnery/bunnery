/** The audit entries' phases, as the list and an entry's detail show them. */
import { defineMessages } from "../../../kit/i18n";

/** An audit entry's phase and reconciled status. */
export const AUDIT_PHASE_TEXT = defineMessages("security.auditPhase", {
  /** An entry recording something that happened (not a change). */
  event: "Event",
  /** The entry that confirms an intent's change was made. */
  done: "Done",
  /** An intent whose done entry was written. */
  intentDone: "Intent, done",
  /** An intent whose change is there, though no done entry was written. */
  intentApplied: "Intent, applied (no done entry)",
  /** An intent whose change was not made. */
  intentNotApplied: "Intent, not applied",
  /** An intent whose outcome is not known yet. */
  intent: "Intent",
});
