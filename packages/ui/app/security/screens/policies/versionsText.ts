/** The policy versions screen's text. Only the versions screen's chunk imports it. */
import { defineMessages } from "../../../kit/i18n";

/** The policy versions screen's messages. */
export const POLICY_VERSIONS_TEXT = defineMessages("security.policyVersions", {
  /** The banner's title when two versions could not be compared. */
  compareFailed: "Could not compare the versions",
  /** The spinner while two versions are compared. */
  comparing: "Comparing",
  /** Shown when the two versions compared are the same. */
  same: "The two versions are the same.",
  /** The toast after a rollback; `number` is the new version's number. */
  rolledBack: "Rolled back: published version {number}",
  /** The breadcrumb's link back to the scope's policy editor. */
  editorLink: "The policy editor",
  /** The page's title; `scope` is the scope's name. */
  title: "Versions: {scope}",
  /** The notice when someone published the scope first. */
  conflict:
    "Someone published this scope since you read it: nothing was rolled back.",
  /** The conflict notice's button, reading the versions again. */
  reload: "Reload",
  /** The notice after a rollback opened an approval; `id` is the approval's id, `status` its status as the API names it. */
  approvalOpened:
    "<strong>Approval {id} opened</strong> ({status}): a second operator must approve this rollback before it goes out.",
  /** The error view's title when the versions could not be read. */
  readFailed: "The versions could not be read",
  /** The versions table's name, read by screen readers. */
  table: "Versions",
  /** The table's column of compare boxes, read by screen readers. */
  compare: "Compare",
  /** The table's column of version numbers. */
  version: "Version",
  /** The table's column of when each version was published. */
  published: "Published",
  /** The table's column of who published each version. */
  by: "By",
  /** The table's column of each version's message. */
  message: "Message",
  /** The table's column of row actions, read by screen readers. */
  actions: "Actions",
  /** A version's compare box; `number` is the version's number. */
  compareVersion: "Compare version {number}",
  /** The badge on the published version. */
  publishedBadge: "published",
  /** The button comparing a version with the published one. */
  compareWithPublished: "Compare with published",
  /** The button rolling back to a version. */
  rollBack: "Roll back to this",
  /** Shown when the scope has no version. */
  empty: "Nothing published yet.",
  /** The pager's name, read by screen readers. */
  pages: "Versions pages",
  /** The comparison card's title. */
  compared: "Compared",
  /** Shown when one version is ticked. */
  tickOneMore: "Tick one more version to compare.",
  /** The publish dialog's summary of a rollback; `number` is the version rolled back to. */
  rollbackSummary:
    "Version {number}'s content is published again as a new version.",
});
