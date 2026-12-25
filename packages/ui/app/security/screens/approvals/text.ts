/** The approvals list's text. */
import { defineMessages } from "../../../kit/i18n";

/** The approvals list's messages. */
export const APPROVALS_TEXT = defineMessages("security.approvals", {
  /** The page's heading, and the table's name for screen readers. */
  title: "Approvals",
  /** The page's description. */
  description:
    "Changes that need a second person: each waits here until another operator approves or rejects it, or it expires.",
  /** The error's title when the list could not be read. */
  readFailed: "The approvals could not be read",
  /** The empty list's title. */
  emptyTitle: "No approval.",
  /** The empty list's description. */
  emptyDescription: "No change on this scope has asked for a second person.",
  /** The column of what each approval would do. */
  columnChange: "Change",
  /** The scope column's header. */
  columnScope: "Scope",
  /** The column of who asked. */
  columnAskedBy: "Asked by",
  /** The column of when it was asked. */
  columnAsked: "Asked",
  /** The column of when it expires. */
  columnExpires: "Expires",
  /** The column of where it stands. */
  columnState: "State",
  /** The pager's name, read by screen readers. */
  pages: "Approval pages",
});
