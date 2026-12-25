/** What an approval would do and where it stands, as the list and an approval's detail name them. */
import { defineMessages } from "../../../kit/i18n";

/** The approvals' changes and states. */
export const APPROVAL_LABELS_TEXT = defineMessages("security.approvalsLabels", {
  /** A change that publishes a policy. */
  policyPublish: "Publish a policy",
  /** A change that rolls a policy back. */
  policyRollback: "Roll a policy back",
  /** A change that binds a role to an operator. */
  roleBindingCreate: "Bind a role",
  /** A change that removes a role binding. */
  roleBindingDelete: "Remove a role binding",
  /** A change that sets a service identity. */
  serviceIdentityPut: "Change a service identity",
  /** A change that removes a service identity. */
  serviceIdentityDelete: "Remove a service identity",
  /** A change that lifts every ban matching a filter. */
  bansLift: "Lift matching bans",
  /** A change to the idle timeout's settings. */
  sessionPolicyUpdate: "Change the idle timeout",
  /** A change to the partner gateway settings. */
  partnerSettingsUpdate: "Change the partner gateway settings",
  /** An approval waiting for a second operator. */
  statusPending: "Pending",
  /** A change published in an emergency, waiting for a second operator's review. */
  statusReview: "Review (published in an emergency)",
  /** An approved change. */
  statusApproved: "Approved",
  /** A rejected change. */
  statusRejected: "Rejected",
  /** An approval nobody decided in time. */
  statusExpired: "Expired",
  /** A policy change whose policy changed since it was asked. */
  statusStale: "Stale (the policy moved on)",
});
