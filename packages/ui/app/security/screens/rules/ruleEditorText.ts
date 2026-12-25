/** The request-rule editor's text: its fields, the refusals of a rule that cannot be saved, and the policy editor's list of rules. */
import { defineMessages } from "../../../kit/i18n";

/** The request-rule editor's messages. */
export const RULE_EDITOR_TEXT = defineMessages("security.ruleEditor", {
  /** An action option: refuse the request. */
  actionBlock: "Block (refuse)",
  /** An action option: challenge the client. */
  actionChallenge: "Challenge",
  /** An action option: ask the client for a CAPTCHA token. */
  actionCaptcha: "Ask for a CAPTCHA token",
  /** An action option: ban the client's address. */
  actionBan: "Ban the client address",
  /** An action option: drop the connection without an answer. */
  actionDrop: "Drop the connection",
  /** An action option: only record the hit. */
  actionLog: "Log only",
  /** A mode option: the rule acts. */
  modeEnforce: "Enforced",
  /** A mode option: the rule only records what it would do. */
  modeDryRun: "Dry run (recorded as what it would do)",
  /** A mode option: the rule does nothing. */
  modeOff: "Off",
  /** The rule id field's label. */
  id: "Id",
  /** The example in the rule id field. */
  idPlaceholder: "e.g. block-wp-login",
  /** The label of the select choosing what a hit does. */
  action: "A hit",
  /** The mode select's label. */
  mode: "Mode",
  /** The offence weight field's label. */
  weight: "Weight (0–100)",
  /** The refusal's status field's label. */
  status: "Status",
  /** The refusal's problem code field's label. */
  code: "Problem code",
  /** The ban length field's label. */
  duration: "Ban for",
  /** The example in the ban length field, when it is left to the ban ladder. */
  durationPlaceholder: "the ladder's length",
  /** The checkbox that bans until an operator lifts the ban. */
  untilLifted: "until lifted",
  /** The label of the select choosing how verified crawlers are treated. */
  crawlers: "Verified crawlers",
  /** The crawlers select's first option: the default, verified crawlers are held to the rule. */
  crawlersDefault: "Held to it (the default)",
  /** The crawlers select's option: verified crawlers are held to the rule. */
  crawlersApply: "Held to it",
  /** The crawlers select's option: verified crawlers skip the rule. */
  crawlersSkip: "Skipped (logged as a crawler probe)",
  /** The checkbox that locks the rule for the scopes below. */
  locked: "Locked: the scopes below cannot override it",
  /** The heading over the rule's condition. */
  when: "When",
  /** Shown when saving the rule failed with no reason given. */
  notSaved: "The rule was not saved.",
  /** The rule form's name, read by screen readers. */
  formLabel: "Request rule",
  /** The card's title around the rule's fields. */
  card: "The rule",
  /** The save button while it saves. */
  saving: "Saving…",
  /** The save button. */
  save: "Save to the draft",
  /** The button that leaves the editor. */
  cancel: "Cancel",
});

/** Why a rule cannot be saved. */
export const RULE_MODEL_TEXT = defineMessages("security.ruleModel", {
  /** Why a rule's id is refused. */
  badId: "An id is 1 to 64 letters, digits, _, . and -",
  /** Why a rule's weight is refused. */
  badWeight: "The weight is a number from 0 to 100",
  /** Why a rule's status is refused. */
  badStatus: "The status is a whole number from 400 to 599",
  /** Why a rule cannot be added; `id` is the rule's id. */
  exists: "A rule “{id}” exists already",
});

/** The policy editor's list of request rules. */
export const REQUEST_RULES_TEXT = defineMessages("security.requestRules", {
  /** Shown when the policy has no rule of its own. */
  none: "No rule of its own.",
  /**
   * One of the policy's own rules, before its buttons. `id` is the rule's
   * id; `mode` its mode (`dryRun` and `off` show a badge, `enforce`
   * none); `action` what a hit does (`block`, `ban`, …); `when` its
   * condition as JSON, shown as code; `locked` is `yes` when the scopes
   * below cannot override it (a badge). `dry`, `off` and `badge` are the
   * badges.
   */
  ownLine:
    "<code>{id}</code> {mode, select, dryRun {<dry>Dry run</dry>} off {<off>Off</off>} other {}} {action} when <code>{when}</code>{locked, select, yes { <badge>locked below</badge>} other {}}",
  /** The button that opens a rule in the editor. */
  edit: "Edit",
  /** The button that removes a rule. */
  remove: "Remove",
  /** The button that adds a rule. */
  add: "Add a rule",
  /** The editor's name, read by screen readers, for a new rule. */
  newRule: "New rule",
  /** The editor's name, read by screen readers, for a rule changed. */
  editRule: "Edit the rule",
  /** The button that puts the edited rule in the list. */
  apply: "Apply",
  /** The button that leaves the editor without a change. */
  cancel: "Cancel",
  /** The heading over the rules inherited from the scopes above. */
  inherited: "Inherited",
  /**
   * A rule inherited from a scope above. `id` is the rule's id; `scope`
   * the scope it came from; `locked` is `yes` when that scope locked it
   * (a badge, `badge`); `action` what a hit does (`block`, `ban`, …);
   * `when` its condition as JSON, shown as code.
   */
  inheritedLine:
    "<code>{id}</code> from {scope}{locked, select, yes { <badge>locked</badge>} other {}}: {action} when <code>{when}</code>",
});
