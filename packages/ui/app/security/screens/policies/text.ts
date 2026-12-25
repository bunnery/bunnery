/**
 * The policy editor's text: the editor and its tabs, the fields and
 * controls of its forms, the keyed items, the offence ladder, the crawler
 * tab, the crawler conflicts, the draft's effect on each service and the
 * one-line summaries of its tables. Only the editor's chunk imports it.
 */
import type { Text } from "../../../kit/i18n";
import type { PolicyTab } from "./sections";
import { defineMessages } from "../../../kit/i18n";

/** The policy editor's own messages. */
export const POLICY_EDITOR_TEXT = defineMessages("security.policyEditor", {
  /** The page's title; `scope` is the scope's name. */
  title: "Policy: {scope}",
  /** The header's link to the scope's version history. */
  versions: "Versions",
  /** The spinner while the policy and its schema load. */
  loading: "Loading the policy",
  /** The error view's title when the policy could not be read. */
  loadFailed: "Could not read the policy",
  /** The error view's title when the policy's JSON Schema could not be read. */
  schemaFailed: "Could not read the policy's schema",
  /** The example in a tab's JSON editor (keep the JSON as it is). */
  jsonPlaceholder: '\'{ "mode": "enforce" }\'',
  /** The name of a tab's JSON editor; `tab` is the tab's label. */
  tabJson: "{tab} as JSON",
  /** Under a tab's JSON editor, when the JSON is not an object. */
  notObject: "must be a JSON object",
  /** Under a tab's JSON editor, when it names keys of another tab; `keys` are the tab's keys and `outside` the others, each a comma-separated list of policy keys. */
  outsideKeys: "this tab edits {keys}; not {outside}",
  /** The fold under a tab's JSON editor holding the published effective values. */
  effectiveValues: "The published effective values",
  /** The banner's title when the draft's changes could not be read. */
  changesFailed: "Could not read the draft's changes",
  /** The spinner while the draft's changes load. */
  changesLoading: "Reading the changes",
  /** Shown when the draft has no change against the published version. */
  changesNone: "The draft matches the published version.",
  /** The toast after the draft is saved. */
  saved: "Draft saved",
  /** The toast after a publish; `number` is the new version's number. */
  published: "Published version {number}",
  /** The lists tab's summary; `own` is the entries set on this scope, `inherited` those inherited; the link opens the lists screen. */
  listsSummary:
    "{own, plural, one {# entry} other {# entries}} set here{inherited, plural, =0 {} other {, # inherited}}. <link>Open the lists</link> to search, add, import and export them (saved into the same draft).",
  /** The request rules tab's link to the request tester, and what it tests against. */
  testRequest:
    "<link>Test a request</link> against this scope's draft or its published policy.",
  /** The notice when someone saved the draft first. */
  conflictDraft:
    "Someone saved this scope's draft since you read it: your unsaved changes were not saved.",
  /** The notice when someone published the scope first. */
  conflictHead:
    "Someone published this scope since you read it: publish again from the current version.",
  /** The conflict notice's button, reading the scope again. */
  reload: "Reload",
  /** The banner's title when a save failed. */
  notSaved: "The draft was not saved",
  /** A save issue's path when it is about the whole policy. */
  wholePolicy: "(policy)",
  /** The notice after a publish opened an approval; `id` is the approval's id, `status` its status as the API names it. */
  approvalOpened:
    "<strong>Approval {id} opened</strong> ({status}): a second operator must approve this publish before it goes out.",
  /** The approval notice's button. */
  dismiss: "Dismiss",
  /** The card's title listing the draft's changes. */
  changesTitle: "The draft's changes",
  /** Under the draft's changes while there are unsaved edits. */
  unsavedNotListed: "Unsaved changes are not in this list until saved.",
  /** The heading over the draft's effect on each service. */
  effectHeading: "What it does to each service",
  /** The section nav's name, read by screen readers. */
  layers: "Policy layers",
  /** The action bar's source, editing a draft over nothing published; `revision` is the draft's revision. */
  sourceDraftNoHead:
    "Editing the draft (revision {revision}, nothing published yet).",
  /** The action bar's source, editing a draft; `revision` is the draft's revision, `head` the published version's number. */
  sourceDraftOverHead:
    "Editing the draft (revision {revision}, over published version {head}).",
  /** The action bar's source, editing the published version; `head` is its number. */
  sourceHead: "Editing published version {head}: a save makes a draft.",
  /** The action bar's source when nothing is published or drafted. */
  sourceNone: "Nothing published yet: a save makes the first draft.",
  /** After the action bar's source; `count` is the items in dry run. */
  dryRun:
    "{count, plural, one {# item in dry run.} other {# items in dry run.}}",
  /** The badge while there are unsaved edits. */
  unsaved: "Unsaved changes",
  /** The save button while it saves. */
  saving: "Saving…",
  /** The save button. */
  saveDraft: "Save draft",
  /** The button dropping the unsaved edits. */
  forget: "Forget changes",
  /** The button deleting the saved draft. */
  discardDraft: "Discard draft",
  /** The button opening the publish dialog. */
  publish: "Publish…",
  /** The publish dialog's summary of what a publish does. */
  publishSummary: "The draft becomes the published policy.",
  /** The discard confirmation's title. */
  discardTitle: "Discard the draft?",
  /** The discard confirmation's text when nothing is published. */
  discardNoHead: "The draft is deleted: nothing has been published yet.",
  /** The discard confirmation's text; `head` is the published version's number. */
  discardHead:
    "The draft is deleted, and the scope shows published version {head} again.",
  /** The discard confirmation's button. */
  discard: "Discard",
  /** The discard confirmation's button while it works. */
  discarding: "Discarding…",
  /** The toast after the draft is discarded. */
  discarded: "Draft discarded",
  /** The button leaving a tab's JSON for its form. */
  backToForm: "Back to the form",
  /** The button showing a tab as JSON. */
  editAsJson: "Edit as JSON",
});

/** The editor's tab labels, by tab id. */
export const POLICY_TABS_TEXT = defineMessages("security.policyTabs", {
  /** The tab of the policy's mode, environment, service and keys. */
  general: "General",
  /** The tab of the trust check, internal traffic and service identity. */
  identity: "Identity and trust",
  /** The tab of the allow and deny lists. */
  lists: "Lists",
  /** The tab of the crawler allowance. */
  crawlers: "Crawlers",
  /** The tab of concurrency and message limits. */
  connections: "Connections",
  /** The tab of the rate limits and presets. */
  limits: "Rate limits",
  /** The tab of the counted rules, the offence ladder and bans. */
  counted: "Counted rules and ladder",
  /** The tab of the request shape limits. */
  shape: "Request shape",
  /** The tab of the request rules. */
  rules: "Request rules",
  /** The tab of the deception settings. */
  deception: "Deception",
  /** The tab of the bot signals. */
  bots: "Bot signals",
  /** The tab of the sign-in profiles and identifiers. */
  signin: "Sign-in",
  /** The tab of the API keys. */
  apikeys: "API keys",
  /** The tab editing the whole policy as JSON. */
  json: "Whole policy (JSON)",
});

/** A key of {@link POLICY_TABS_TEXT}. */
type TabKey = keyof typeof POLICY_TABS_TEXT.messages;

/** Each tab's label key, by tab id; a tab not named here shows its own label. */
const TAB_LABEL_KEYS: Readonly<Partial<Record<string, TabKey>>> = {
  general: "general",
  identity: "identity",
  lists: "lists",
  crawlers: "crawlers",
  connections: "connections",
  limits: "limits",
  counted: "counted",
  shape: "shape",
  rules: "rules",
  deception: "deception",
  bots: "bots",
  signin: "signin",
  apikeys: "apikeys",
  json: "json",
};

/** `tab`'s label in the locale shown (its own label for a tab this module does not name). */
export function tabLabel(
  t: Text<typeof POLICY_TABS_TEXT.messages>,
  tab: PolicyTab,
): string {
  const key = TAB_LABEL_KEYS[tab.id];
  return key === undefined ? tab.label : t(key);
}

/** Where a field's value comes from, and the controls of the generated forms. */
export const POLICY_FIELDS_TEXT = defineMessages("security.policyFields", {
  /** A locked item's note; the tag is the scope that locked it, a link to its editor. */
  lockedBy: "Locked by <scope></scope>",
  /** A field's or item's origin: set on this scope. */
  setHere: "Set here",
  /** A field's or item's origin; the tag is the scope it comes from, a link to its editor. */
  inheritedFrom: "Inherited from <scope></scope>",
  /** A field's origin: set nowhere, the built-in default applies. */
  default: "Default",
  /** The hover text of a field set here over an inherited value; `value` is the inherited value as JSON, `scope` the scope's name. */
  overFrom: "Over {value} from {scope}",
  /** The button removing a field's own value when nothing above sets it. */
  resetToDefault: "Reset to default",
  /** The button removing a field's own value, back to the inherited one. */
  resetToInherited: "Reset to inherited",
  /** The button copying an inherited value here to change it. */
  override: "Override",
  /** A switch's name for a true-or-false field. */
  on: "On",
  /** The switch turning a section off; `label` is the section's name. */
  offLabel: "{label}: off",
  /** The switch beside a section that can be turned off. */
  off: "Off",
  /** A select's option for a value not set. */
  notSet: "(not set)",
  /** A select's empty first option. */
  chooseValue: "Choose a value",
  /** A number's or text's example; `example` is the example value. */
  example: "e.g. {example}",
  /** A text's example when the schema gives none; `label` is the field's name, in lower case. */
  exampleOf: "e.g. a {label}",
  /** A duration's example (keep the unit letters: the API reads them). */
  durationExample: "e.g. 5m, 30s or 1h",
  /** A list's example, one item a line. */
  linesExample: "e.g. /admin (one per line)",
  /** The example in a field's JSON editor (keep the JSON as it is). */
  jsonExample: 'e.g. [\'{ "id": "per-ip", "limit": 300, "window": "1m" }\']',
});

/** The keyed lists' tables and their item dialog (rate limits, counted rules). */
export const KEYED_ITEMS_TEXT = defineMessages("security.keyedItems", {
  /** The item dialog's title for an existing limit; `id` is its id. */
  editLimit: "Edit limit {id}",
  /** The item dialog's title for an existing counted rule; `id` is its id. */
  editCountedRule: "Edit counted rule {id}",
  /** The item dialog's title, and the button, for a new limit. */
  newLimit: "New limit",
  /** The item dialog's title, and the button, for a new counted rule. */
  newCountedRule: "New counted rule",
  /** Shown when no limit is set on this scope or above. */
  noneLimit: "No limit here or above.",
  /** Shown when no counted rule is set on this scope or above. */
  noneCountedRule: "No counted rule here or above.",
  /** The item dialog's cancel button. */
  cancel: "Cancel",
  /** The item dialog's button putting the item in the draft. */
  apply: "Apply",
  /** The table's column of item ids. */
  id: "Id",
  /** The table's column of item summaries. */
  what: "What",
  /** The table's column of item modes. */
  mode: "Mode",
  /** The table's column of where an item comes from. */
  whereFrom: "Where from",
  /** The table's column of row actions, read by screen readers. */
  actions: "Actions",
  /** An item's origin when it overrides an inherited one; the tag is the scope it overrides, a link to its editor. */
  overrides: "Overrides <scope></scope>",
  /** The button turning an inherited item off on this scope. */
  turnOff: "Turn off here",
  /** The button editing an own item. */
  edit: "Edit",
  /** The button removing an own item. */
  remove: "Remove",
});

/** The offence ladder's group. */
export const LADDER_TEXT = defineMessages("security.ladder", {
  /** The group's title. */
  title: "Offence ladder",
  /** The switch turning the ladder off. */
  off: "Ladder: off",
  /** The steps table's title. */
  steps: "Steps",
  /** The steps table's column of scores. */
  score: "Score",
  /** The steps table's column of actions. */
  action: "Action",
  /** The steps table's column of ban lengths. */
  banLength: "Ban length",
  /** The steps table's column of row actions, read by screen readers. */
  actions: "Actions",
  /** A step's score example. */
  scoreExample: "e.g. 10",
  /** A step's score field's name; `n` is the step's place, from 1. */
  stepScore: "Step {n, number} score",
  /** A step's action field's name; `n` is the step's place, from 1. */
  stepAction: "Step {n, number} action",
  /** A step's ban length field's name; `n` is the step's place, from 1. */
  stepBanLength: "Step {n, number} ban length",
  /** A step's ban length example (a duration as the API reads it: keep the unit letter). */
  banLengthExample: "1h",
  /** The action option asking for a challenge. */
  challenge: "Challenge",
  /** The action option banning. */
  ban: "Ban",
  /** The button removing a step. */
  remove: "Remove",
  /** The steps' origin when no scope sets them. */
  defaultSteps: "Default steps",
  /** The button adding a step. */
  addStep: "Add a step",
});

/** The crawler tab. */
export const CRAWLERS_TEXT = defineMessages("security.crawlers", {
  /** The conflicts card's title. */
  conflictsTitle: "Conflicts the agents report",
  /** The error view's title when the agents could not be read. */
  agentsFailed: "The agents could not be read",
  /** Shown while the agents load. */
  readingAgents: "Reading the agents…",
  /** The allowance card's title. */
  allowedTitle: "Allowed crawlers",
  /** The allowed crawlers' field. */
  allowed: "Allowed",
  /** The allowed crawlers' help. */
  allowedHint:
    "The registry's crawlers; verified ones get the allowance. AI crawlers are not in the registry: add one under Custom.",
  /** The allowed crawlers' help, when custom crawlers are listed too. */
  allowedHintCustom:
    "The registry's crawlers and the custom ones; verified ones get the allowance. AI crawlers are not in the registry: add one under Custom.",
  /** The traffic card's title. */
  trafficTitle: "Verified crawler traffic, last 24 hours",
  /** The error view's title when the crawler series could not be read. */
  seriesFailed: "The crawler series could not be read",
  /** Shown while the series loads. */
  readingSeries: "Reading the series…",
  /** The traffic table's caption, read by screen readers. */
  caption: "Each verified crawler's requests and outcomes",
  /** The traffic table's column of crawlers. */
  crawler: "Crawler",
  /** The column of a crawler's verified requests. */
  outcomeRequest: "Requests",
  /** The column of a crawler's not-found answers. */
  outcomeNotFound: "404s",
  /** The column of a crawler's answers refused by its own rate limit. */
  outcomeLimited: "429s (its limit)",
  /** The column of probe hits the allowance lifted. */
  outcomeProbe: "Probe hits lifted",
  /** The column of honeypot hits the allowance lifted. */
  outcomeHoneypot: "Honeypot hits lifted",
  /** The column of requests claiming the crawler and failing verification. */
  outcomeSpoofed: "Spoofed claimants",
  /** Shown when no verified crawler traffic was recorded. */
  empty: "No verified crawler traffic recorded.",
  /** The spoofed claimants' total; `count` is the number. */
  spoofed:
    "Spoofed claimants in all (a crawler's name, failing verification; each counted under the crawler it claimed): {count, number}",
});

/** The crawler conflicts the agents report. */
export const POLICY_CONFLICTS_TEXT = defineMessages(
  "security.policyConflicts",
  {
    /** Shown when no agent serves the scope. */
    noAgents: "No agent serves this scope: nothing reports conflicts.",
    /** Shown when the agents report no conflict; `count` is the agents that check. */
    none: "{count, plural, one {No conflict reported by the # agent that checks.} other {No conflict reported by the # agents that check.}}",
    /** A ban covering a crawler's range; `crawler` is the crawler, `ban` the ban's id, `range` the range, `services` the services reporting it (a comma-separated list). */
    ban: "<strong>{crawler}</strong>: ban <code>{ban}</code> covers its range <code>{range}</code> ({services}). A verified {crawler} crawler is refused there, and the site may drop out of its index.",
    /** A list entry covering a crawler's range; `crawler` is the crawler, `entry` the entry's key, `range` the range, `services` the services reporting it (a comma-separated list). */
    entry:
      "<strong>{crawler}</strong>: list entry <code>{entry}</code> covers its range <code>{range}</code> ({services}). A verified {crawler} crawler is refused there, and the site may drop out of its index.",
    /** Shown when an agent found more conflicts than it sends. */
    truncated: "An agent found more than it reports (32 each).",
    /** The note under the conflicts. */
    note: "These are the published policy's conflicts, as the services' agents report them: only the agents hold the crawlers' ranges, so a draft's new conflicts appear only after it is published.",
  },
);

/** A draft's effect on each service under its scope. */
export const DRAFT_EFFECT_TEXT = defineMessages("security.draftEffect", {
  /** The notice when the estimate budget is spent. */
  limited:
    "Too many estimates this minute (they share a budget with the impact estimate): try again in a minute.",
  /** The notice's button. */
  retry: "Try again",
  /** The banner's title when the comparison failed. */
  failed: "Could not compare the services' effective policies",
  /** The spinner while the services are compared. */
  loading: "Comparing the services' effective policies",
  /** The summary; `services` is the services compared, `changed` those that change or would break. */
  summary:
    "{services, plural, one {# service compared} other {# services compared}}: {changed, plural, one {# changes or would break} other {# change or would break}}.",
  /** A service's heading; `service` is its name, `count` its changes. */
  serviceChanges:
    "{service}: {count, plural, one {# change} other {# changes}}",
  /** A service's heading when the draft does not compile for it; `service` is its name. */
  serviceBroken: "{service}: the draft does not compile for it",
  /** The last line of a service's changes; `count` is the changes not listed. */
  more: "and {count, number} more",
  /** The services the draft leaves unchanged; `services` is a comma-separated list of their ids. */
  unchanged: "Unchanged: {services}.",
  /** The services not shown; `services` is a comma-separated list of them, each with its reason. */
  skipped: "Not shown: {services}.",
  /** One service not shown; `service` is its id, `reason` why, as the API says it. */
  skippedItem: "{service} ({reason})",
  /** The services past the bound; `count` is their number. */
  notCompared:
    "{count, plural, one {# more service not compared (200 at most).} other {# more services not compared (200 at most).}}",
});

/** The one-line summaries in the keyed lists' tables. */
export const POLICY_SUMMARIES_TEXT = defineMessages(
  "security.policySummaries",
  {
    /** A rate limit; `limit` is its count, `window` its window, `key` what it counts by. */
    limit: "{limit} per {window} by {key}",
    /** A rate limit on some routes; `routes` is a comma-separated list of them. */
    limitOn: "{limit} per {window} by {key} on {routes}",
    /** A counted rule; `threshold` is its count, `event` the event counted, `window` its window, `action` what it does. */
    counted: "{threshold} × {event} in {window} → {action}",
    /** A counted rule with a ban length; `duration` is the length. */
    countedFor: "{threshold} × {event} in {window} → {action} {duration}",
    /** A counted rule whose ban lasts until lifted. */
    countedUntilLifted:
      "{threshold} × {event} in {window} → {action} until lifted",
  },
);

/** What the editor says about the policy's JSON Schema. */
export const POLICY_SCHEMA_TEXT = defineMessages("security.policySchema", {
  /** The error when the API's document lacks the policy's schema; `component` is the schema's name in it. */
  noComponent: "the API's OpenAPI document has no {component} component",
});
