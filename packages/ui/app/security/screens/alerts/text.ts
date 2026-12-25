/** The alerts screens' messages: the tabs, the open alerts, the rules, the channels and the delivery log. */
import { defineMessages } from "../../../kit/i18n";

/** The alerts screen's frame, and the words every alerts tab shares. */
export const ALERTS_TEXT = defineMessages("security.alerts", {
  /** The page heading; `scope` is the scope on screen, as people read it. */
  title: "Alerts: {scope}",
  /** The tab list's accessible name. */
  tabsLabel: "Alerts",
  /** The tab of the alerts open now. */
  tabOpen: "Open",
  /** The tab of the alert rules. */
  tabRules: "Rules",
  /** The tab of the alert channels. */
  tabChannels: "Channels",
  /** The tab of the delivery log. */
  tabDeliveries: "Delivery log",
  /** The tab of the dead letters. */
  tabDeadLetters: "Dead letters",
  /** Shown instead of the tabs when the control plane runs no alerting; `<code>` marks the option's name. */
  notConfigured:
    "This control plane runs no alerting (its <code>alerts</code> option is not set).",
  /** A severity as a value in a list or a badge (lower case); `severity` is its API value. */
  severity:
    "{severity, select, info {info} warning {warning} critical {critical} other {{severity}}}",
  /** A severity as a choice in a form; `severity` is its API value. */
  severityOption:
    "{severity, select, info {Info} warning {Warning} critical {Critical} other {{severity}}}",
  /** The severity column of a delivery that carried a digest (several alerts at once, no severity of its own). */
  digest: "digest",
  /** A channel's type, for people; `type` is its API value. */
  channelType:
    "{type, select, webhook {Webhook} slack {Slack-compatible webhook} email {Email} other {{type}}}",
  /** A rule's state when it is on. */
  on: "On",
  /** A rule's state when it is off. */
  off: "Off",
  /** A cell with no value. */
  none: "—",
  /** The id field's label, on the rule and channel forms. */
  idLabel: "Id",
  /** The delete button, and the delete dialog's confirm button. */
  delete: "Delete",
  /** The delete dialog's confirm button while it deletes. */
  deleting: "Deleting…",
  /** The save button of a form for something that exists. */
  save: "Save",
  /** The "any" first option of a select that may be left open. */
  any: "Any",
});

/** The open alerts tab's messages. */
export const OPEN_ALERTS_TEXT = defineMessages("security.openAlerts", {
  /** The error's heading when the open alerts could not be read. */
  loadFailed: "The open alerts could not be read",
  /** The section's and the table's accessible name. */
  label: "Open alerts",
  /** The tab's introduction. */
  intro:
    "Open on this instance now. An alert closes by itself when its rule's condition stops holding.",
  /** The empty state's title. */
  emptyTitle: "No alert is open.",
  /** The empty state's description. */
  emptyDescription: "No rule's condition holds on this instance now.",
  /** The rule column's header. */
  ruleHeader: "Rule",
  /** The scope column's header. */
  scopeHeader: "Scope",
  /** The column of when each alert opened. */
  sinceHeader: "Since",
});

/** The alert rules tab's messages. */
export const ALERT_RULES_TEXT = defineMessages("security.alertRules", {
  /** The section's and the table's accessible name. */
  label: "Alert rules",
  /** The toolbar's accessible name. */
  actionsLabel: "Alert rule actions",
  /** The link to the form for a new rule. */
  newRule: "New rule",
  /** The error's heading when the rules could not be read. */
  loadFailed: "The alert rules could not be read",
  /** The empty state's title. */
  emptyTitle: "No alert rule.",
  /** The empty state's description. */
  emptyDescription:
    "An alert rule watches a figure and tells its channels when the figure crosses its line.",
  /** The rule column's header. */
  ruleHeader: "Rule",
  /** The scope column's header. */
  scopeHeader: "Scope",
  /** The severity column's header. */
  severityHeader: "Severity",
  /** The column of what each rule watches. */
  watchesHeader: "Watches",
  /** The channels column's header. */
  channelsHeader: "Channels",
  /** The column of whether each rule is on. */
  stateHeader: "State",
  /** The pager's accessible name. */
  pagerLabel: "Alert rule pages",
});

/** The alert rule form's messages. */
export const ALERT_RULE_FORM_TEXT = defineMessages("security.alertRuleForm", {
  /** The link back to the rules list. */
  back: "Alert rules",
  /** The spinner's label while the rule loads. */
  loading: "Loading the rule",
  /** The error's heading when the rule could not be read. */
  loadFailed: "The alert rule could not be read",
  /** Refusal of an id of the wrong form. */
  idInvalid:
    "An id is 1 to 64 letters, digits, _, . and -, starting with a letter or digit.",
  /** Refusal of an empty title. */
  titleRequired: "Give the rule a title.",
  /** Refusal of a scope of the wrong form. */
  scopeInvalid: "The scope is global, group:'<id>' or service:'<id>'.",
  /** Refusal by the API because the rule changed since it was read, or the new id is taken. */
  conflict: "The rule changed meanwhile (or the id is taken): reload it.",
  /** A save that failed without an answer from the API. */
  notSaved: "The rule was not saved.",
  /** The metric field's label. */
  metric: "Metric",
  /** The metric field's example. */
  metricExample: "e.g. requests",
  /** The dimensions field's label. */
  dims: "Dimensions",
  /** The dimensions field's example. */
  dimsExample: "e.g. action=block, rule=ladder",
  /** The side card's title, for a rule that exists. */
  statusTitle: "Status",
  /** The side card's state label. */
  state: "State",
  /** The side card's severity label. */
  severity: "Severity",
  /** The side card's scope label. */
  scope: "Scope",
  /** The side card's channels label, and the channels' fieldset legend. */
  channels: "Channels",
  /** The side card's channels when the rule names none. */
  noChannels: "none",
  /** The form card's title for a new rule. */
  newTitle: "New alert rule",
  /** The form's accessible name. */
  formLabel: "Alert rule",
  /** The id field's example. */
  idExample: "e.g. ban-storm",
  /** The title field's label. */
  title: "Title",
  /** The title field's example. */
  titleExample: "e.g. Ban storm on checkout",
  /** The scope field's example. */
  scopeExample: "e.g. global, group:payments or service:checkout",
  /** The condition kind's label. */
  watches: "Watches",
  /** A window field's label. */
  windowMinutes: "Window (minutes)",
  /** A window field's example. */
  windowExample: "e.g. 5",
  /** A rate's value field's label. */
  perMinute: "Per minute",
  /** A rate's value field's example. */
  perMinuteExample: "e.g. 120",
  /** A threshold's value field's label. */
  total: "Total",
  /** A threshold's value field's example. */
  totalExample: "e.g. 500",
  /** The group-by field's label. */
  groupBy: "Each value of (optional)",
  /** A threshold's group-by field's example. */
  groupByExample: "e.g. rule",
  /** The prefix field's label. */
  prefix: "Starting with (optional)",
  /** The prefix field's example. */
  prefixExample: "e.g. canary:",
  /** A baseline's total metric field's label. */
  totalMetric: "Out of metric",
  /** A baseline's total metric field's example. */
  totalMetricExample: "e.g. requests",
  /** A baseline's total dimensions field's label. */
  totalDims: "Out of dimensions",
  /** A baseline's total dimensions field's example. */
  totalDimsExample: "e.g. action=allow",
  /** A baseline's days of history field's label. */
  baselineDays: "Days of history",
  /** A baseline's days of history field's example. */
  baselineDaysExample: "e.g. 7",
  /** A baseline's factor field's label. */
  factor: "Times its usual share",
  /** A baseline's factor field's example. */
  factorExample: "e.g. 3",
  /** A baseline's minimum field's label. */
  minimum: "At least counted",
  /** A baseline's minimum field's example. */
  minimumExample: "e.g. 100",
  /** A sustained condition's hours field's label. */
  hours: "Hours in a row (1–168)",
  /** A sustained condition's hours field's example. */
  hoursExample: "e.g. 6",
  /** A sustained condition's group-by field's example. */
  sustainedGroupByExample: "e.g. crawler",
  /** A ban storm's number of bans field's label. */
  bans: "Bans",
  /** A ban storm's number of bans field's example. */
  bansExample: "e.g. 50",
  /** A ban storm's source field's label. */
  source: "Source",
  /** A ban storm's source choice: bans made by the automatic rules. */
  sourceAuto: "Automatic",
  /** A ban storm's source choice: bans made by hand. */
  sourceManual: "Manual",
  /** An agent-silent condition's field's label. */
  silentFor: "Silent for (minutes)",
  /** An agent-silent condition's field's example. */
  silentForExample: "e.g. 10",
  /** An agent-warning condition's kinds field's label. */
  kinds: "Warning kinds (* for any)",
  /** An agent-warning condition's kinds field's example. */
  kindsExample: "e.g. store.down, trust.misconfigured",
  /** An agent-warning condition's heartbeat age field's label. */
  maxAge: "Heartbeat at most (minutes, optional)",
  /** An agent-warning condition's heartbeat age field's example. */
  maxAgeExample: "e.g. 5",
  /** Shown in the channels fieldset when there is no channel to pick. */
  noChannelChoice:
    "No channel to send to (the alert is still raised and logged).",
  /** A channel's checkbox label; `name` is the channel's name, `type` its type's API value. */
  channelChoice: "{name} ({type})",
  /** The checkbox that turns the rule on. */
  enabled: "On",
  /** The save button while it saves. */
  saving: "Saving…",
  /** The save button of a new rule. */
  make: "Make the rule",
  /** The delete dialog's title; `title` is the rule's title. */
  deleteTitle: "Delete the rule “{title}”",
  /** The delete dialog's text. */
  deleteBody: "Its open alert, if any, closes; nothing more is raised.",
});

/** The alert channels tab's messages. */
export const ALERT_CHANNELS_TEXT = defineMessages("security.alertChannels", {
  /** The section's and the table's accessible name. */
  label: "Channels",
  /** The toolbar's accessible name. */
  actionsLabel: "Channel actions",
  /** The link to the form for a new channel. */
  newChannel: "New channel",
  /** The error's heading when the channels could not be read. */
  loadFailed: "The channels could not be read",
  /** The empty state's title. */
  emptyTitle: "No channel.",
  /** The empty state's description. */
  emptyDescription: "A channel is where the alert rules send their alerts.",
  /** The channel column's header. */
  channelHeader: "Channel",
  /** The type column's header. */
  typeHeader: "Type",
  /** The column of where each channel sends. */
  sendsToHeader: "Sends to",
  /** The column of which of the control plane's own alerts each channel also receives. */
  receivesHeader: "Also receives",
  /** The alert kinds a channel also receives, with the least severity; `kinds` is the kinds, `severity` the least severity (lower case, as the API names it). */
  receivesFrom: "{kinds} ({severity} and up)",
  /** The pager's accessible name. */
  pagerLabel: "Channel pages",
});

/** The alert channel form's messages. */
export const ALERT_CHANNEL_FORM_TEXT = defineMessages(
  "security.alertChannelForm",
  {
    /** The link back to the channels list. */
    back: "Channels",
    /** The spinner's label while the channel loads. */
    loading: "Loading the channel",
    /** The error's heading when the channel could not be read. */
    loadFailed: "The channel could not be read",
    /** Refusal by the API because the channel changed since it was read, or the new id is taken. */
    conflict: "The channel changed meanwhile (or the id is taken): reload it.",
    /** An action that failed, with the API's reason; `action` is which (`save`, `rotate` or `test`), `reason` the API's words. */
    failedWith:
      "{action, select, save {Not saved} rotate {Not rotated} other {The test was not sent}}: {reason}",
    /** An action that failed without an answer from the API; `action` is which (`save`, `rotate` or `test`). */
    failed:
      "{action, select, save {Not saved.} rotate {Not rotated.} other {The test was not sent.}}",
    /** Refusal of an id of the wrong form. */
    idInvalid: "An id is 1 to 64 letters, digits, _, . and -.",
    /** Said once a change is saved. */
    saved: "Saved.",
    /** Said once a test message is queued. */
    testQueued: "A test message is queued: the delivery log shows how it went.",
    /** The side card's title, for a channel that exists. */
    statusTitle: "Status",
    /** The side card's type label. */
    type: "Type",
    /** The side card's label of where the channel sends. */
    sendsTo: "Sends to",
    /** Where a webhook sends, when the API did not say. */
    unknownUrl: "?",
    /** The button that queues a test message. */
    sendTest: "Send a test",
    /** The button that rotates a webhook's signing secret. */
    rotate: "Rotate the signing secret",
    /** The form card's title for a new channel. */
    newTitle: "New channel",
    /** The one-time secret's label. */
    secretLabel: "The webhook's signing secret",
    /** What the one-time secret is for. */
    secretUse: "Verify the webhook's signatures with it",
    /** The form's accessible name. */
    formLabel: "Channel",
    /** Refusal of an empty name. */
    nameRequired: "Give the channel a name.",
    /** The id field's example. */
    idExample: "e.g. ops-pager",
    /** The name field's label. */
    name: "Name",
    /** The name field's example. */
    nameExample: "e.g. Ops pager",
    /** The addresses field's label, for an email channel. */
    addresses: "Addresses (commas)",
    /** The addresses field's example. */
    addressesExample: "e.g. ops@example.com, security@example.com",
    /** The URL field's label, for a new channel. */
    url: "URL",
    /** The URL field's label, for a channel that exists; `url` is where it sends now (scheme and host). */
    urlNow: "URL (now {url}; type a new one to change it)",
    /** The URL field's example. */
    urlExample: "e.g. https://hooks.example.com/alerts",
    /** The kinds field's label. */
    kinds:
      "Also receives the control plane's alerts (kinds, commas; * for all)",
    /** The kinds field's example. */
    kindsExample: "e.g. breakGlass.login, agent.offline (or *)",
    /** The least severity field's label. */
    minSeverity: "Least severity",
    /** The save button of a new channel. */
    make: "Make the channel",
    /** The delete dialog's title; `name` is the channel's name. */
    deleteTitle: "Delete the channel “{name}”",
    /** The delete dialog's text. */
    deleteBody:
      "Rules naming it keep raising alerts, sent to their other channels.",
  },
);

/** The delivery log's and dead letters' messages. */
export const ALERT_LOG_TEXT = defineMessages("security.alertLog", {
  /** The filter toolbar's accessible name. */
  filtersLabel: "Filters",
  /** The channel filter's label. */
  channel: "Channel",
  /** The channel filter's example. */
  channelExample: "e.g. ops-pager",
  /** A delivery that went through. */
  outcomeSent: "Sent",
  /** A delivery that failed and is retried. */
  outcomeFailed: "Failed, retried",
  /** A delivery given up on. */
  outcomeDead: "Dead letter",
  /** The delivery log's section and table name. */
  deliveriesLabel: "Delivery log",
  /** The error's heading when the delivery log could not be read. */
  deliveriesLoadFailed: "The delivery log could not be read",
  /** The delivery log's empty state title. */
  deliveriesEmptyTitle: "No delivery yet.",
  /** The delivery log's empty state description. */
  deliveriesEmptyDescription: "No alert has been sent to a channel yet.",
  /** The column of when each try happened. */
  whenHeader: "When",
  /** The channel column's header. */
  channelHeader: "Channel",
  /** The alert kind column's header. */
  alertHeader: "Alert",
  /** The severity column's header. */
  severityHeader: "Severity",
  /** The outcome column's header. */
  outcomeHeader: "Outcome",
  /** The tries column's header. */
  triesHeader: "Tries",
  /** The column of why a try failed. */
  whyHeader: "Why",
  /** The delivery log's pager's name. */
  deliveriesPager: "Delivery log pages",
  /** Said once a dead letter is queued again; `id` is its id. */
  replayed: "Dead letter {id} queued again.",
  /** A replay the API refused; `reason` is the API's words. */
  replayFailedWith: "Not replayed: {reason}",
  /** A replay that failed without an answer from the API. */
  replayFailed: "Not replayed.",
  /** The dead letters' section and table name. */
  deadLabel: "Dead letters",
  /** The error's heading when the dead letters could not be read. */
  deadLoadFailed: "The dead letters could not be read",
  /** The dead letters' empty state title. */
  deadEmptyTitle: "No dead letter.",
  /** The dead letters' empty state description. */
  deadEmptyDescription:
    "No alert has been given up on: each reached its channel or is still being retried.",
  /** The column of when each letter was given up on. */
  diedHeader: "Died",
  /** The column of each letter's last failure. */
  lastFailureHeader: "Last failure",
  /** The replay column's header, and each row's replay button. */
  replay: "Replay",
  /** The dead letters' pager's name. */
  deadPager: "Dead letter pages",
});

/** An alert rule's condition: what each kind watches, the form's refusals, and the one-line description. */
export const ALERT_CONDITIONS_TEXT = defineMessages(
  "security.alertConditions",
  {
    /** The threshold kind, as a choice. */
    typeThreshold: "A metric's total over a window reaches a value",
    /** The rate kind, as a choice. */
    typeRate: "A metric's rate per minute reaches a value",
    /** The baseline kind, as a choice. */
    typeBaseline: "A metric's share spikes above its usual share at this hour",
    /** The sustained kind, as a choice. */
    typeSustained: "A metric counts in every one of the last hours",
    /** The ban storm kind, as a choice. */
    typeBanStorm: "Many bans made in a window",
    /** The agent-silent kind, as a choice. */
    typeAgentSilent: "An agent goes silent",
    /** The agent-warning kind, as a choice. */
    typeAgentWarning: "An agent reports a warning",
    /** Refusal of a dimension that is not `key=value`; `pair` is what was typed. */
    notPair: "“{pair}” is not key=value",
    /** Refusal of an empty metric. */
    metricRequired: "Name the metric",
    /** Refusal of an empty total metric (baseline). */
    totalMetricRequired: "Name the total's metric",
    /** Refusal of a window that is not a number above 0. */
    windowPositive: "The window must be a number above 0",
    /** Refusal of a value that is not a number above 0. */
    valuePositive: "The value must be a number above 0",
    /** Refusal of a factor that is not a number above 0. */
    factorPositive: "The factor must be a number above 0",
    /** Refusal of a silence that is not a number above 0. */
    silencePositive: "The silence must be a number above 0",
    /** Refusal of a heartbeat age that is not a number above 0. */
    heartbeatPositive: "The heartbeat's age must be a number above 0",
    /** Refusal of days of history that are not a whole number above 0. */
    daysWhole: "The days of history must be a whole number above 0",
    /** Refusal of a minimum that is not a whole number above 0. */
    minimumWhole: "The minimum must be a whole number above 0",
    /** Refusal of hours that are not a whole number above 0. */
    hoursWhole: "The hours must be a whole number above 0",
    /** Refusal of a number of bans that is not a whole number above 0. */
    bansWhole: "The number of bans must be a whole number above 0",
    /** Refusal of more than a week of hours. */
    hoursMost: "The hours are at most 168",
    /** Refusal of an empty list of warning kinds. */
    kindsRequired: "Name a warning kind, or * for any",
    /** A duration in minutes, in a description; `count` is the minutes. */
    minutes: "{count, number} min",
    /** A duration in whole hours, in a description; `count` is the hours. */
    hours: "{count, number} h",
    /** A metric with its dimensions, in a description; `metric` is its name, `dims` its `key=value` pairs. */
    metricDims: "{metric} ({dims})",
    /** A threshold, described; `metric` is the metric, `value` the total reached, `window` the window. */
    describeThreshold: "{metric} ≥ {value, number} in {window}",
    /** A threshold counted per value of a dimension, described; `groupBy` is the dimension. */
    describeThresholdGrouped:
      "{metric} ≥ {value, number} in {window}, per {groupBy}",
    /** A threshold counted per value of a dimension starting with a prefix, described; `prefix` is the prefix. */
    describeThresholdPrefixed:
      "{metric} ≥ {value, number} in {window}, per {groupBy} starting “{prefix}”",
    /** A rate, described; `value` is the rate per minute reached. */
    describeRate: "{metric} ≥ {value, number}/min over {window}",
    /** A baseline, described; `total` is the metric it is a share of, `factor` the times its usual share, `days` the days of history, `minimum` the least counted. */
    describeBaseline:
      "{metric} share of {total} ≥ {factor, number}× its usual over {window} ({days, plural, one {# day} other {# days}}, at least {minimum, number})",
    /** A sustained condition, described; `hours` is the hours in a row. */
    describeSustained:
      "{metric} in each of the last {hours, plural, one {# hour} other {# hours}}",
    /** A sustained condition counted per value of a dimension, described; `groupBy` is the dimension. */
    describeSustainedGrouped:
      "{metric} in each of the last {hours, plural, one {# hour} other {# hours}}, per {groupBy}",
    /** A ban storm, described; `source` is the bans' source (`auto`, `manual`, or `any`), `value` the bans, `window` the window. */
    describeBanStorm:
      "{source, select, auto {≥ {value, plural, one {# auto ban} other {# auto bans}} in {window}} manual {≥ {value, plural, one {# manual ban} other {# manual bans}} in {window}} other {≥ {value, plural, one {# ban} other {# bans}} in {window}}}",
    /** An agent-silent condition, described; `after` is how long. */
    describeAgentSilent: "an agent silent for {after}",
    /** An agent-warning condition, described; `kinds` is the warning kinds. */
    describeAgentWarning: "an agent reports {kinds}",
  },
);
