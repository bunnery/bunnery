/**
 * The queue screen's panels' text: demand, limits, repeat series,
 * throughput, workers, and the Summon tab with its policy. The words the
 * Summoning and Events screens share with the Summon tab are in
 * `./shared/text`, and a demand reading's figures in `./demandFigures/text`.
 */
import { defineMessages } from "../../../../kit/i18n";

/** The Demand panel's messages. */
export const DEMAND_PANEL_TEXT = defineMessages("jobs.demandPanel", {
  /** The spinner's label while the reading loads. */
  loading: "Loading demand",
  /** The banner's title when the reading fails. */
  loadFailed: "Could not load demand",
  /** The note on a paused queue's reading. */
  paused:
    "The queue is paused, so it demands nothing: demand and outstanding read 0 whatever is waiting, and a scaler polling them scales to zero.",
  /** The note on a reading whose counts reached the backend's cap. */
  capped:
    "At least these many: a count reached the backend's cap, so every figure is a lower bound (≥).",
  /** The note on a reading the backend's fallback approximated. */
  approximate:
    "Approximate (≈): this backend cannot count demand directly, so due now is only 1 or 0, stalled counts every active job while no worker is live, and the next due time is known only while nothing is due. Right as a trigger, not as a count.",
  /** The label of the live workers figure. */
  workersLabel: "Workers",
  /** What the live workers figure counts. */
  workersHint:
    "Live workers on the queue, from their heartbeats, paused ones included. 0 on a backend that keeps no worker records.",
  /** The label of the next due time. */
  nextDueLabel: "Next due",
  /** The next due time when nothing is scheduled. */
  noneScheduled: "None scheduled",
  /** The tooltip of an approximate next due time. */
  nextDueApproximate: "Approximate: known only while nothing is due.",
  /** What the next due time is. */
  nextDueHint: "The earliest delayed job or retry still in the future.",
  /** The label of when the reading was taken. */
  readLabel: "Read",
  /** The note above the scaler URLs. */
  urlsNote:
    "A scaler reads the same figures from these URLs (JSON, and the Prometheus text format), with the credentials this API asks for.",
  /** The label of the Prometheus text format URL. */
  prometheus: "Prometheus",
  /** A copy button's accessible name; `format` is the URL's format (JSON, Prometheus). */
  copyUrl: "Copy the {format} demand URL",
});

/** The Limits panel's messages. */
export const LIMITS_TEXT = defineMessages("jobs.limits", {
  /** The summary when no limit is set. */
  none: "No limits are set on this queue.",
  /** A row's summary with a rate only: `max` jobs per `window` (a duration such as "1m"). */
  summaryRate: "{max} per {window}",
  /** A row's summary with a concurrency only: `count` jobs at once. */
  summaryConcurrency: "{count} at once",
  /** A row's summary with both: `max` jobs per `window`, `count` at once. */
  summaryBoth: "{max} per {window}, {count} at once",
  /** A row's summary with neither. */
  summaryNone: "none",
  /** The queue-wide row's name, in the summary and as the editor's label prefix. */
  queue: "Queue",
  /** A row's rate max label; `label` is "Queue" or the job name. */
  rateMaxLabel: "{label}: rate max",
  /**
   * A row's rate max hint; `scope` is `queue` for the queue-wide row,
   * `named` for a named row (`name`), anything else for one not yet named.
   */
  rateMaxHint:
    "The most {scope, select, queue {jobs on this queue} named {jobs named “{name}”} other {jobs with this name}} that may START in one rate window, across every worker. Set it with the window beside it; leave both empty for no rate limit.",
  /** The rate max input's example. */
  rateMaxPlaceholder: "e.g. 100",
  /** A row's rate window label; `label` is "Queue" or the job name. */
  rateWindowLabel: "{label}: rate window",
  /** A row's rate window hint. */
  rateWindowHint:
    "The length of the rate window: milliseconds (60000), or a duration such as “1 minute” or “30 seconds”. Starts are counted over this window.",
  /** The rate window input's example. */
  rateWindowPlaceholder: "e.g. 1 minute",
  /** A row's concurrency label; `label` is "Queue" or the job name. */
  concurrencyLabel: "{label}: concurrency",
  /** A row's concurrency hint; `scope` and `name` as in the rate max hint. */
  concurrencyHint:
    "The most {scope, select, queue {jobs on this queue} named {jobs named “{name}”} other {jobs with this name}} that may RUN at once, counted across every worker — on top of each worker's own concurrency, which still applies. A worker that dies holds its share until its lock expires. Empty means no limit.",
  /** The concurrency input's example. */
  concurrencyPlaceholder: "e.g. 10",
  /** The toast after saving; `queue` is its name. */
  saved: "Saved the limits of {queue}",
  /** The toast after removing every limit; `queue` is its name. */
  removed: "Removed the limits of {queue}",
  /** The editor form's accessible name. */
  formLabel: "Queue limits",
  /** The per-name limits' legend. */
  perName: "Per-name limits",
  /** The per-name limits when there are none. */
  perNameNone: "None.",
  /** A per-name row's name field label, and its label while unnamed; `index` counts from 1. */
  nameLabel: "Name {index}",
  /** A per-name row's name field hint. */
  nameHint:
    "The job name these limits apply to, exactly as jobs are added with it (e.g. “send-email”). They apply on top of the queue's own. A name at its limit is skipped, not waited behind, so other names keep running.",
  /** The name input's example. */
  namePlaceholder: "e.g. send-email",
  /** The button removing a named row; `name` is the job name. */
  removeNamed: "Remove {name}",
  /** The button removing a row not yet named; `index` counts from 1. */
  removeUnnamed: "Remove name {index}",
  /** The button adding a per-name row. */
  addName: "Add a name",
  /** The banner's title when the limits changed while saving. */
  contended: "The limits changed while saving. Retry to save again.",
  /** The banner's title when saving fails. */
  saveFailed: "Could not save the limits",
  /** The save button while saving. */
  saving: "Saving…",
  /** The save button. */
  save: "Save limits",
  /** The button that asks to remove every limit. */
  removeAll: "Remove all limits…",
  /** The removal confirmation's title; `queue` is its name. */
  confirmTitle: "Remove every limit on {queue}?",
  /** The removal confirmation's description. */
  confirmDescription:
    "Workers stop rate-limiting and capping this queue once they refresh their limits.",
  /** The removal confirmation's button. */
  confirmLabel: "Remove limits",
});

/** The Repeatables panel's messages, and its edit-data dialog's. */
export const REPEATABLES_TEXT = defineMessages("jobs.repeatables", {
  /** The toast after removing a series; `key` is its key. */
  removed: "Removed the repeat series {key}",
  /** The toast after disabling a series; `key` is its key. */
  disabled:
    "Disabled the repeat series {key}: it schedules nothing until enabled",
  /** The toast after enabling a series; `key` is its key. */
  enabled:
    "Enabled the repeat series {key}: its next occurrence is scheduled from now",
  /** The error toast's title when a disable or enable fails. */
  toggleFailed: "Could not change the repeat series",
  /** The spinner's label while the series load. */
  loading: "Loading repeatables",
  /** The banner's title when the series fail to load. */
  loadFailed: "Could not load repeatables",
  /** The empty state's title. */
  emptyTitle: "No repeatables",
  /** The empty state's description. */
  emptyDescription: "No repeat series is scheduled on this queue.",
  /** The table's accessible name; `queue` is its name. */
  tableLabel: "Repeatables of {queue}",
  /** The Key column's header. */
  keyHeader: "Key",
  /** The Name column's header. */
  nameHeader: "Name",
  /** The Schedule column's header. */
  scheduleHeader: "Schedule",
  /** The Next run column's header. */
  nextRunHeader: "Next run",
  /** The Runs column's header. */
  runsHeader: "Runs",
  /** The Data column's header. */
  dataHeader: "Data",
  /** The actions column's hidden header. */
  actionsHeader: "Actions",
  /** The badge of a disabled series. */
  disabledBadge: "Disabled",
  /** That badge's tooltip. */
  disabledHint: "Schedules nothing until it is enabled",
  /** A disabled series' next run. */
  pausedDisabled: "paused (disabled)",
  /** The accessible name of a series' data tree; `key` is its key. */
  dataLabel: "Data of {key}",
  /** The edit button's accessible name; `key` is the series' key. */
  editLabel: "Edit the data of repeatable {key}",
  /** The edit button. */
  edit: "Edit data…",
  /** The remove button's accessible name; `key` is the series' key. */
  removeLabel: "Remove repeatable {key}",
  /** The remove button. */
  remove: "Remove…",
  /** The pager's accessible name. */
  pagerLabel: "Repeatable pages",
  /** The removal confirmation's title; `key` is the series' key. */
  confirmTitle: "Remove the repeat series {key}?",
  /** The removal confirmation's description. */
  confirmDescription:
    "No further occurrences are scheduled. Jobs it already produced stay.",
  /** The removal confirmation's button. */
  confirmLabel: "Remove",
  /** The disable button. */
  disable: "Disable",
  /** The enable button. */
  enable: "Enable",
  /** The disable button's accessible name; `key` is the series' key. */
  disableLabel: "Disable repeatable {key}",
  /** The enable button's accessible name; `key` is the series' key. */
  enableLabel: "Enable repeatable {key}",
  /** The disable button while its request runs. */
  disabling: "Disabling…",
  /** The enable button while its request runs. */
  enabling: "Enabling…",
  /** A change to a series that no longer exists; `key` is its key. */
  seriesGone:
    "The repeat series “{key}” no longer exists: somebody removed it, or it ended. Refresh to see the series there are now.",
  /** The edited data is not JSON. */
  dataInvalid: "The data is not valid JSON.",
  /** The edited data is over the API's size limit. */
  dataTooLarge: "The data is larger than the API accepts.",
  /** The edited data is empty. */
  dataMissing: "Enter the new data as JSON (null is allowed).",
  /** The toast after saving a series' data; `key` is its key. */
  dataSaved: "Saved the data of the repeat series {key}",
  /** The edit dialog's title; `key` is the series' key. */
  editTitle: "Edit the data of {key}",
  /** The edit dialog's description. */
  editDescription:
    "Every occurrence from now on runs with this data, and so does the one already scheduled, unless a worker has started it. The schedule stays as it is.",
  /** The edit dialog's cancel button. */
  cancel: "Cancel",
  /** The edit dialog's save button while saving. */
  saving: "Saving…",
  /** The edit dialog's save button. */
  save: "Save",
  /** The data field's label. */
  dataField: "Data",
  /** The data field's hint. */
  dataHint: "JSON; null is allowed.",
  /** The data editor's example: a JSON object. */
  dataPlaceholder:
    '\'{\' "report": "daily-sales", "recipients": ["ops@example.com"] \'}\'',
});

/** The Throughput panel's messages. */
export const THROUGHPUT_TEXT = defineMessages("jobs.throughput", {
  /** The 15-minute window's option. */
  window15: "Last 15 minutes",
  /** The hour window's option. */
  window60: "Last hour",
  /** The 6-hour window's option. */
  window360: "Last 6 hours",
  /** The 24-hour window's option. */
  window1440: "Last 24 hours",
  /** The window picker's label. */
  windowLabel: "Window",
  /** The spinner's label while the chart loads. */
  loading: "Loading throughput",
  /** The banner's title when the chart fails to load. */
  loadFailed: "Could not load throughput",
  /** The chart's accessible name; `queue` is its name, `window` the window (`m15`, `m60`, `m360`, `m1440`). */
  chartLabel:
    "{queue}: jobs per minute, {window, select, m15 {last 15 minutes} m60 {last hour} m360 {last 6 hours} other {last 24 hours}}",
  /** The chart's summary; `label` is its accessible name. */
  summary:
    "{label}: {completed, number} completed, {failed, number} failed, peak {peak, number} per minute.",
  /** The legend's completed count. */
  legendCompleted: "Completed {count, number}",
  /** The legend's failed count. */
  legendFailed: "Failed {count, number}",
  /** The legend's busiest minute. */
  legendPeak: "Peak {count, number}/min",
  /** A bar's tooltip; `minute` is its time of day. */
  barTitle: "{minute}: {completed} completed, {failed} failed",
  /** The hidden table's Minute header. */
  minuteHeader: "Minute",
  /** The hidden table's Completed header. */
  completedHeader: "Completed",
  /** The hidden table's Failed header. */
  failedHeader: "Failed",
});

/** The queue's Workers panel's messages. */
export const WORKERS_PANEL_TEXT = defineMessages("jobs.workersPanel", {
  /** The spinner's label while the workers load. */
  loading: "Loading workers",
  /** The banner's title when they fail to load. */
  loadFailed: "Could not load workers",
  /** The empty state's title. */
  emptyTitle: "No live workers",
  /** The empty state's description. */
  emptyDescription: "No worker has reported for this queue recently.",
  /** The table's accessible name; `queue` is its name. */
  tableLabel: "Workers of {queue}",
});

/** The Summon tab's Policy block: each row's label, value and hint. */
export const SUMMON_POLICY_TEXT = defineMessages("jobs.summonPolicy", {
  /** The line in place of the Policy block for a controller in another process. */
  elsewhere: "Its policy is known only where its controller runs.",
  /** The Boot budget row's value while the summoner is not ready and the policy set none. */
  providerDefaultBoot: "(provider default)",
  /** The Workers row's hint. */
  workersHint:
    "While the summoner is not ready, the configured values; once it is, they may be lowered to a wake pool's size.",
  /** The tooltip of a value's "default" tag. */
  defaultHint: "The policy does not set this: the default applies.",
  /** The tooltip of a per-queue value's "override" tag. */
  overrideHint: "Set for this queue by the unit's overrides.",
  /** The on-add trigger. */
  triggerOnAdd: "On add",
  /** The events trigger. */
  triggerEvents: "Events",
  /** The poll trigger. */
  triggerPoll: "Poll",
  /** A trigger that is off; `label` is the trigger. */
  triggerOff: "{label} off",
  /** The poll trigger with its interval; `label` is the trigger, `every` a duration ("10s"). */
  pollEvery: "{label} every {every}",
  /** The debounce of the add and event triggers; `debounce` is a duration ("250ms"). */
  coalesced: "(coalesced {debounce})",
  /** `servedBy: "any-worker"`. */
  servedByAny: "any live worker",
  /** `servedBy: "summoned-only"`. */
  servedBySummoned: "summoned workers only",
  /** `jobsPerWorker: null`: one worker whatever the depth. */
  jobsPerWorkerAny: "one regardless of depth",
  /** Jobs per worker. */
  jobsPerWorker: "{count, plural, one {# job} other {# jobs}} per worker",
  /** A platform that sends no stop signal. */
  shutdownNone: "no stop signal (in-invocation)",
  /**
   * The platform's shutdown: its `signal` (SIGTERM), its `grace` (a
   * duration), and with `hasMax` `yes`, the longest grace `max`.
   */
  shutdown:
    "{signal}, {grace} grace{hasMax, select, yes { (up to {max})} other {}}",
  /** The Triggers row's label. */
  triggersLabel: "Triggers",
  /** The Triggers row's hint. */
  triggersHint: "What makes the controller check for work to summon for.",
  /** The Workers row's label. */
  workersLabel: "Workers",
  /** The most workers. */
  atMost: "at most {count, number}",
  /** The most attempts on their way at once. */
  atMostStarting: "at most {count, number} starting",
  /** The Cooldown row's label. */
  cooldownLabel: "Cooldown",
  /** The Cooldown row's hint. */
  cooldownHint: "The least time between two attempts.",
  /** The Backoff row's label. */
  backoffLabel: "Backoff",
  /** The backoff's longest wait; `max` is a duration. */
  doublingTo: "doubling to {max}",
  /** The Backoff row's hint. */
  backoffHint:
    "The wait after a failed or lost attempt, doubling with each one in a row.",
  /** The Circuit row's label. */
  circuitLabel: "Circuit",
  /** The failures in a row that open the circuit. */
  opensAfter: "opens after {count, plural, one {# failure} other {# failures}}",
  /** How long a circuit stays open; `time` is a duration. */
  openFor: "for {time}",
  /** The Circuit row's hint. */
  circuitHint:
    "Failed or lost attempts in a row that stop summoning, and for how long before one trial attempt.",
  /** The Group circuit row's label. */
  groupCircuitLabel: "Group circuit",
  /** The failures in a row across the group that open its circuit. */
  opensAfterGroup:
    "opens after {count, plural, one {# failure} other {# failures}} across the group",
  /** The Group circuit row's hint. */
  groupCircuitHint:
    "The summon group's shared circuit: failures of this summoner's kind on any of its queues.",
  /** The Boot budget row's label. */
  bootBudgetLabel: "Boot budget",
  /** The Boot budget row's hint. */
  bootBudgetHint:
    "How long an attempt counts as a worker on its way before it is lost.",
  /** The Longest life row's label. */
  lifetimeLabel: "Longest life",
  /** The platform's lifetime cap; `time` is a duration. */
  platformCap: "platform cap {time}",
  /** The Longest life row's hint. */
  lifetimeHint: "The longest a summoned worker may live.",
  /** The Shutdown row's label. */
  shutdownLabel: "Shutdown",
  /** The Shutdown row's hint. */
  shutdownHint:
    "What the platform sends to stop a unit, and how long it waits: declared by the provider, not set by the policy.",
  /** The Scale down row's label. */
  scaleDownLabel: "Scale down",
  /** When a scale-style summoner goes back to zero; `time` is a duration. */
  scaleDown: "to zero after {time} idle",
  /** The Summon timeout row's label. */
  summonTimeoutLabel: "Summon timeout",
  /** The Summon timeout row's hint. */
  summonTimeoutHint: "How long one call to the summoner may take.",
  /** The Served by row's label. */
  servedByLabel: "Served by",
  /** The Served by row's hint. */
  servedByHint: "Which live workers count as serving the queue.",
  /** The Env row's label. */
  envLabel: "Env",
  /** The Env row's value with no names. */
  envNone: "none",
  /** The Env row's hint. */
  envHint:
    "The names the policy adds to every summoned worker's environment. Their values are never sent.",
  /** The From summoned workers row's label. */
  fromSummonedLabel: "From summoned workers",
  /** A yes value. */
  yes: "yes",
  /** A no value. */
  no: "no",
  /** The From summoned workers row's hint. */
  fromSummonedHint:
    "Whether this controller may run in a summoned process or a runner child.",
  /** The Failure hook row's label. */
  failureHookLabel: "Failure hook",
  /** A hook that is set. */
  hookSet: "set",
  /** A hook that is not set. */
  hookNotSet: "not set",
  /** The Failure hook row's hint. */
  failureHookHint:
    "Whether an onSummonFailed hook is called on failed attempts.",
  /** The muted tag of a value the policy did not set. */
  defaultTag: "default",
  /** The tag of a per-queue value the unit's overrides set. */
  overrideTag: "override",
});

/** The Summon tab's messages, beside those it shares with the Summoning screen. */
export const SUMMON_PANEL_TEXT = defineMessages("jobs.summonPanel", {
  /** The toast after a reset that cleared the budget too; `queue` is its name. */
  resetDoneBudget:
    "Reset the summon state of {queue}: failures, backoff, circuit and budget usage cleared",
  /** The toast after a reset; `queue` is its name. */
  resetDone:
    "Reset the summon state of {queue}: failures, backoff and circuit cleared",
  /** The spinner's label while the status loads. */
  loading: "Loading summon status",
  /** The banner's title when the status fails to load. */
  loadFailed: "Could not load the summon status",
  /** The empty state's title when no controller runs here. */
  emptyTitle: "No summoner here",
  /** The empty state's description. */
  emptyDescription:
    "No summon controller for this queue runs in this API's process.",
  /** The note on a status read from another process's controller. */
  stored:
    "This queue's controller runs in another process: its state is read from the store, and it can be summoned or reset only from there.",
  /** The note when another group's workers were seen on the queue; `groups` lists them. */
  overlapsQueue:
    "Workers summoned for another summon group ({groups}) were seen on this queue at the last check: two units may be serving the same queue.",
  /** The note when another group's workers were seen on a shared unit's queues; `groups` lists them. */
  overlapsUnit:
    "Workers summoned for another summon group ({groups}) were seen on this unit's queues at the last check: two units may be serving the same queues.",
  /** The actions group's accessible name. */
  actionsLabel: "Summon actions",
  /** The button that asks to summon now. */
  summonNow: "Summon now…",
  /** The button that asks to reset. */
  reset: "Reset…",
  /** The summon confirmation's title; `queue` is its name. */
  summonTitle: "Summon a worker for {queue} now?",
  /** The summon confirmation's description. */
  summonDescription:
    "Runs one check of the queue's summon controller now. The circuit, the budget, the attempts already on their way and the guard against two controllers summoning at once all still apply.",
  /** The summon confirmation's button. */
  summonConfirm: "Summon now",
  /** The skip-cooldown checkbox. */
  skipCooldown: "Skip the cooldown",
  /** The skip-cooldown checkbox's hint. */
  skipCooldownHint:
    "Summon even if the last attempt was recent or the provider reported it was full. Nothing else is skipped.",
  /** The reset confirmation's title; `queue` is its name. */
  resetTitle: "Reset the summon state of {queue}?",
  /** The reset confirmation's description. */
  resetDescription:
    "Clears the consecutive failures, the backoff and an open circuit, so the next check may summon. Attempts already on their way are kept.",
  /** The reset confirmation's button. */
  resetConfirm: "Reset",
  /** The clear-budget checkbox. */
  clearBudget: "Also clear budget usage",
  /** The clear-budget checkbox's hint. */
  clearBudgetHint:
    "Sets the attempts counted this UTC hour and today back to 0, so the budget allows its full limits again. Every controller on the queue shares the counts.",
  /** The Shared unit row's label. */
  unitLabel: "Shared unit",
  /** The Shared unit row's hint. */
  unitHint:
    "One summoned process serves these queues, and this status is the unit's. Only the queues you may read are listed.",
  /** The shared unit's queues; `count` is how many are listed, `<queues>` the linked names. */
  unitQueues:
    "One process for {count, plural, one {# queue} other {# queues}}: <queues></queues>",
  /** The tooltip of a link to a queue's Summon tab; `queue` is its name. */
  summonTabTitle: "The Summon tab of {queue}",
  /** The mark beside the queue whose Summon tab this is. */
  thisQueue: "(this queue)",
  /** The Last outcome row's label. */
  lastLabel: "Last outcome",
  /** The Last outcome row before any attempt. */
  noneYet: "None yet",
  /** The On their way row's label. */
  pendingLabel: "On their way",
  /** The On their way row's hint. */
  pendingHint: "Summon attempts still counting as workers on their way.",
  /** The Consecutive failures row's label. */
  failuresLabel: "Consecutive failures",
  /** The Consecutive failures row's hint. */
  failuresHint:
    "Failed, unavailable or lost attempts in a row, towards the circuit. A throttled call is not counted, and an auth or misconfiguration error counts enough to open it at once. A registration or a reset clears them.",
  /** The backoff row's label. */
  backoffLabel: "Backing off until",
  /** The at-capacity row's label. */
  capacityLabel: "At capacity until",
  /** The at-capacity row's hint. */
  capacityHint:
    "The provider said it is at its own ceiling: no attempt is made until then, unless you summon now. Not a failure.",
  /** The open circuit row's label. */
  circuitLabel: "Circuit open until",
  /** The open circuit row's hint. */
  circuitHint:
    "After repeated failures nothing is summoned until then, apart from one trial attempt.",
  /** The Budget row's label. */
  budgetLabel: "Budget",
  /** The Summoner block's heading. */
  summonerHeading: "Summoner",
  /** The Provider row's label. */
  providerLabel: "Provider",
  /** The Readiness row's label. */
  readinessLabel: "Readiness",
  /** The Style row's label. */
  styleLabel: "Style",
  /** The provider's default boot budget row's label. */
  bootLabel: "Provider default boot budget",
  /** That row's hint. */
  bootHint:
    "How long an attempt counts as a worker on its way before it is lost, unless the policy sets its own.",
  /** The Longest life row's label. */
  lifetimeLabel: "Longest life",
  /** The Longest life row when the platform declares no limit. */
  noPlatformLimit: "No platform limit known",
  /** The Policy block's heading. */
  policyHeading: "Policy",
  /** The Per queue row's label. */
  perQueueLabel: "Per queue",
  /** The Per queue row's hint. */
  perQueueHint:
    "Each of the unit's queues' own capacity: what its demand alone may ask for.",
  /** The per-queue table's accessible name; `queue` is the tab's queue. */
  perQueueTable: "Per-queue capacity of the unit serving {queue}",
  /** The per-queue table's Queue header. */
  queueHeader: "Queue",
  /** The per-queue table's jobs-per-worker header. */
  jobsPerWorkerHeader: "Jobs per worker",
  /** The per-queue table's most-workers header. */
  maxWorkersHeader: "Max workers",
  /** The attempts table's accessible name; `queue` is its name. */
  pendingTable: "Summon attempts on their way for {queue}",
  /** The attempts table's Attempt header. */
  attemptHeader: "Attempt",
  /** The attempts table's Started header. */
  startedHeader: "Started",
  /** The attempts table's deadline header. */
  lostHeader: "Lost unless a worker registers",
  /** The attempts table's Workers header. */
  workersHeader: "Workers",
  /** The attempts table's Summoner header. */
  summonerHeader: "Summoner",
  /** The attempts table's Handles header. */
  handlesHeader: "Handles",
});
