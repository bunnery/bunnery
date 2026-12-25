/** The audit log's text: the list, its filters and export, and the chain's state. */
import { defineMessages } from "../../../kit/i18n";

/** The audit log's messages. */
export const AUDIT_TEXT = defineMessages("security.audit", {
  /** The page's heading; `scope` is the scope on screen, as people read it. */
  title: "Audit: {scope}",
  /** The page's heading on the global scope, which shows every scope's entries. */
  titleEvery: "Audit: every scope",
  /** The export button while the export runs. */
  exporting: "Exporting…",
  /** The export button. */
  export: "Export (JSON Lines)",
  /** The note after an export; `count` is the number of entries exported. */
  exported:
    "Exported {count, plural, one {# entry} other {# entries}}. The export is itself an audit entry.",
  /** The note when the export failed; `detail` is the server's explanation. */
  exportFailedDetail: "The export failed: {detail}",
  /** The note when the export failed with no explanation. */
  exportFailed: "The export failed.",
  /** The filters toolbar's name, read by screen readers. */
  filters: "Filters",
  /** The actor filter's label. */
  actor: "Actor",
  /** The actor filter's placeholder: an example operator id. */
  actorExample: "e.g. alice",
  /** The action filter's label. */
  action: "Action",
  /** The action filter's placeholder: an example action. */
  actionExample: "policy.publish",
  /** The label of the start of the time range. */
  from: "From",
  /** The label of the end of the time range. */
  to: "To",
  /** The real actor filter's label: the person acting on an operator's behalf. */
  realActor: "Real actor",
  /** The real actor filter's placeholder. */
  realActorExample: "e.g. the admin who acted for them",
  /** The real actor filter's tooltip. */
  realActorHint:
    "Only entries made by this person on an operator's behalf (an admin impersonating them, say)",
  /** The order select's label. */
  order: "Order",
  /** The order select's option for the newest entries first. */
  newestFirst: "Newest first",
  /** The order select's option for the oldest entries first. */
  oldestFirst: "Oldest first",
  /** The error's title when the list could not be read. */
  readFailed: "The audit log could not be read",
  /** The table's name, read by screen readers. */
  table: "Audit entries",
  /** The empty list's title. */
  emptyTitle: "No entry matches.",
  /** The empty list's description. */
  emptyDescription: "No audit entry matches these filters.",
  /** The entry number column's header. */
  columnNumber: "#",
  /** The time column's header. */
  columnWhen: "When",
  /** The actor column's header. */
  columnActor: "Actor",
  /** The action column's header. */
  columnAction: "Action",
  /** The scope column's header. */
  columnScope: "Scope",
  /** The phase column's header. */
  columnPhase: "Phase",
  /** The pager's name, read by screen readers. */
  pages: "Audit pages",
});

/** The chain's state's messages. */
export const AUDIT_VERIFY_TEXT = defineMessages("security.auditVerify", {
  /** The card's heading, and its name for screen readers. */
  chain: "The chain",
  /** The verify button while the chain is being verified. */
  verifying: "Verifying…",
  /** The button that verifies every hash of the chain. */
  verify: "Verify the chain",
  /** While the latest checkpoint is read. */
  readingCheckpoint: "Reading the latest checkpoint…",
  /** When no checkpoint has been signed. */
  noCheckpoint: "No checkpoint signed yet.",
  /** The latest checkpoint; `n` is its entry's number, `at` when it was signed and `keyId` the signing key's id. */
  checkpoint: "Latest checkpoint: entry {n}, signed {at} with key {keyId}.",
  /** The error's title when the chain could not be verified. */
  verifyFailed: "The chain could not be verified",
  /** The badge of a chain whose every hash checked. */
  intact: "Intact",
  /** The badge of a chain with a problem. */
  broken: "Broken",
  /** The verdict, after its badge; `entries` and `checkpoints` are the numbers checked. */
  checked:
    "{entries, plural, one {# entry} other {# entries}} checked, {checkpoints, plural, one {# checkpoint} other {# checkpoints}}.",
  /** The verdict, after its badge; `first` and `last` are the numbers of the first and last entries checked. */
  checkedRange:
    "{entries, plural, one {# entry} other {# entries}} checked ({first} to {last}), {checkpoints, plural, one {# checkpoint} other {# checkpoints}}.",
  /** The external sinks' state when none is configured. */
  externalNone: "No external checkpoint sink is configured.",
  /** The external sinks' state when their copies were compared. */
  externalChecked: "Checked against the external sinks' copies.",
  /** The external sinks' state when their copies could not be read back. */
  externalWriteOnly:
    "The external sinks are write-only: their copies could not be read back here.",
  /** A problem; `n` is the entry's number, `reason` the problem's code and `detail` its explanation. */
  problem: "Entry {n}: {reason}, {detail}",
  /** A problem found against a checkpoint; `source` is where that checkpoint came from. */
  problemFrom: "Entry {n}: {reason}, {detail} (checkpoint from {source})",
  /** The heading of the intents that have no done entry. */
  unconfirmedTitle: "Intents with no done entry",
  /** An intent with no done entry whose change is there; `n` is its number, `action` its action, `scope` its scope. */
  unconfirmedThere: "Entry {n}, {action} on {scope}: the change is there",
  /** An intent with no done entry whose change was not made; `n` is its number, `action` its action, `scope` its scope. */
  unconfirmedNotApplied:
    "Entry {n}, {action} on {scope}: the change was not applied",
});
