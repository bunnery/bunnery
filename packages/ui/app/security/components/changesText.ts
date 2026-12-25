/** The changes table's words (`ChangesTable.tsx`). */
import { defineMessages } from "../../kit/i18n";

/** The changes table's messages. */
export const CHANGES_TEXT = defineMessages("security.changes", {
  /** The table's name for screen readers, when the screen gives none. */
  label: "Changes",
  /** The column of where each change is (a path into the document). */
  where: "Where",
  /** The column of the value before the change. */
  before: "Before",
  /** The column of the value after the change. */
  after: "After",
});
