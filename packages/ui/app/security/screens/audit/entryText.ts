/** One audit entry's text. */
import { defineMessages } from "../../../kit/i18n";

/** An audit entry's detail messages. */
export const AUDIT_ENTRY_TEXT = defineMessages("security.auditEntry", {
  /** The link back to the audit log, and the breadcrumb's. */
  audit: "Audit",
  /** The alert when the address names no entry; `n` is the number as written in the address. */
  noEntry: "There is no audit entry “{n}”.",
  /** The error's title when the entry could not be read; `n` is the entry's number. */
  readFailed: "Entry {n} could not be read",
  /** The spinner's label while the entry loads. */
  loading: "Loading the entry",
  /** The page's heading; `n` is the entry's number and `action` its action (`policy.publish`). */
  title: "Entry {n}: {action}",
  /** The card of the entry's facts. */
  facts: "Facts",
  /** When the entry was written. */
  when: "When",
  /** Who acted. */
  actor: "Actor",
  /** The scope the entry is about. */
  scope: "Scope",
  /** The entry's phase and reconciled status. */
  phase: "Phase",
  /** The entry's hash in the chain. */
  hash: "Hash",
  /** The hash of the entry before it in the chain. */
  previousHash: "Previous hash",
  /** The card of the changes the entry lists. */
  changes: "Changes",
  /** The card of the state before and after the change. */
  beforeAfter: "Before and after",
  /** The viewer of the state before the change, read by screen readers. */
  before: "Before",
  /** The viewer of the state after the change, read by screen readers. */
  after: "After",
  /** The card of the rest of the entry, as it was hashed. */
  asHashed: "The entry as hashed",
  /** The viewer of the rest of the entry, read by screen readers. */
  entry: "Entry",
});
