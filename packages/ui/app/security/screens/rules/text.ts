/** The request rules screens' text: the rules list and the page that makes or changes a rule. */
import { defineMessages } from "../../../kit/i18n";

/** The request rules list's messages. */
export const RULES_TEXT = defineMessages("security.rules", {
  /** A rule's mode badge: it only records what it would do. */
  modeDryRun: "Dry run",
  /** A rule's mode badge: it does nothing. */
  modeOff: "Off",
  /** A rule's mode badge: it acts. */
  modeEnforce: "Enforced",
  /** The managed probe set's settings when it is off. */
  managedOff: "Off.",
  /**
   * The managed probe set's settings. `mode` is `enforce` when it acts,
   * anything else in dry run; `excludedCount` is how many probes it leaves
   * out and `excluded` their names, listed; `hasWeight` is `yes` when it
   * sets a weight, and `weight` that weight.
   */
  managed:
    "{mode, select, enforce {Enforced} other {In dry run}}{excludedCount, plural, =0 {} other {, leaving out {excluded}}}{hasWeight, select, yes {, weight {weight, number} a hit} other {}}.",
  /** After the managed probe set's settings: what it holds. `version` is @bunnery/security's release; `code` marks a file name. */
  managedShips:
    "It ships with bun-security {version}: its probes of <code>.env</code>, VCS folders, WordPress and other admin paths, scanner agents and malformed headers change only with a release.",
  /** The spinner while the rules load. */
  loading: "Loading the rules",
  /** The error view's title when the rules could not be read. */
  loadFailed: "The rules could not be read",
  /** A rule's draft column: the draft adds it. */
  addedInDraft: "added in the draft",
  /** A rule's draft column: the draft changes it. */
  changedInDraft: "changed in the draft",
  /** The toast after publishing; `number` is the version published. */
  published: "Published version {number}",
  /** The toast after removing a rule; `id` is the rule's id. */
  removed: "Rule “{id}” removed in the draft",
  /** Shown when the draft changed while a rule was being removed. */
  removeConflict:
    "The draft changed meanwhile: it was read again; remove the rule again if it still should go.",
  /** Shown when removing a rule failed with no reason given. */
  notRemoved: "The rule was not removed.",
  /** The page's title; `scope` is the scope's name. */
  title: "Request rules: {scope}",
  /** The link to the page that tests a request. */
  testRequest: "Test a request",
  /** The link to the page that makes a rule. */
  newRule: "New rule",
  /** The notice while a draft is open; `count` is how many published rules it removes, `removed` their ids, listed. */
  draftOpen:
    "A draft is open: its changes reach no service until it is published{count, plural, =0 {.} other {; it removes {removed}.}}",
  /** The button that opens the publish dialog. */
  publish: "Publish…",
  /** The button that opens the discard dialog. */
  discard: "Discard the draft",
  /** Shown when publishing opened an approval; `link` marks the link to it. */
  approvalOpened:
    "An approval was opened for another operator to decide: <link>open it</link>.",
  /** The card's title, and its table's name, over the scope's own rules. */
  own: "This scope's rules",
  /** The empty state's title when the scope has no rule of its own. */
  ownEmpty: "No rule of its own.",
  /** The empty state's description when the scope has no rule of its own. */
  ownEmptyHint: "It runs the rules it inherits and the managed probe set.",
  /** A column: the rule's id. */
  columnRule: "Rule",
  /** A column: the rule's mode. */
  columnMode: "Mode",
  /** A column: what a hit does. */
  columnAction: "A hit",
  /** A column: the rule's hits in the last 24 hours. */
  columnHits: "Hits (24 h)",
  /** A column: what the rule would have refused in dry run in the last 24 hours. */
  columnWouldBlock: "Would block (24 h, dry run)",
  /** A column: how the draft changes the rule. */
  columnDraft: "Draft",
  /** A column: the rule's edit and remove actions. */
  columnChange: "Change",
  /** A column: the scope an inherited rule came from. */
  columnFrom: "From",
  /** A rule's badge: the scopes below cannot override it. */
  lockedBelow: "locked below",
  /** An inherited rule's badge: the scope above locked it. */
  locked: "locked",
  /** The link that opens a rule in the editor. */
  edit: "Edit",
  /** The button that removes a rule, and the remove dialog's confirm button. */
  remove: "Remove",
  /** The card's title over the managed probe set. */
  managedTitle: "The managed probe set",
  /** The card's title over the inherited rules. */
  inherited: "Inherited",
  /** The inherited rules table's name, read by screen readers. */
  inheritedLabel: "Inherited rules",
  /** The publish dialog's summary. */
  publishSummary:
    "Publishes the draft's rules (and any other change it holds).",
  /** Shown when the scope was published while the draft was being published. */
  publishConflict:
    "The scope was published meanwhile: the draft was read again; publish again once it is checked.",
  /** The remove dialog's title; `id` is the rule's id. */
  removeTitle: "Remove the rule “{id}”?",
  /** The remove dialog's description. */
  removeDescription:
    "It is removed in the draft; services keep it until the draft is published.",
  /** The remove dialog's confirm button while it removes. */
  removing: "Removing…",
  /** The discard dialog's title. */
  discardTitle: "Discard the draft?",
  /** The discard dialog's description. */
  discardDescription:
    "The draft is deleted, with every change it holds, not only its rules.",
  /** The discard dialog's confirm button. */
  discardConfirm: "Discard draft",
  /** The toast after discarding the draft. */
  discarded: "Draft discarded",
});

/** The messages of the page that makes or changes a rule. */
export const RULE_EDIT_TEXT = defineMessages("security.ruleEdit", {
  /** The link back to the rules list, and the breadcrumb's crumb. */
  back: "Request rules",
  /** The spinner while the rule loads. */
  loading: "Loading the rule",
  /** The error view's title when the rules could not be read. */
  loadFailed: "The rules could not be read",
  /** Shown when the scope has no such rule; `scope` is the scope's name, `id` the rule's id. */
  noSuchRule: "{scope} has no rule “{id}”.",
  /** Shown when the rule is inherited; `id` is the rule's id, `scope` the name of the scope it came from. */
  inherited: "“{id}” comes from {scope}: change it there.",
  /** The page's title for a new rule; `scope` is the scope's name. */
  newTitle: "New request rule: {scope}",
  /** The page's title for a rule changed; `id` is the rule's id, `scope` the scope's name. */
  editTitle: "Rule “{id}”: {scope}",
  /** Shown when the draft changed while the rule was being saved. */
  conflict:
    "The draft changed meanwhile: it was read again. Save once more to apply your rule over it.",
  /** Shown when saving the draft failed with no reason given. */
  notSaved: "The draft was not saved.",
  /** The toast after saving; `id` is the rule's id. */
  saved: "Rule “{id}” saved in the draft",
});
