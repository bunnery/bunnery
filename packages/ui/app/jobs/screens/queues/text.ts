/** The queues section's own messages: the queue list, one queue's screen and its queue-wide actions. */
import { defineMessages } from "../../../kit/i18n";

/** The queue list's messages. */
export const QUEUES_TEXT = defineMessages("jobs.queues", {
  /** The page's heading. */
  title: "Queues",
  /** The empty state's title when the caller may not list queues. */
  deniedTitle: "Nothing to show",
  /** The empty state's description when the caller may not list queues. */
  deniedDescription: "You may not list queues on this API.",
  /** The search toolbar's name, read by screen readers. */
  searchGroup: "Queue search",
  /** The search box's label, read by screen readers. */
  searchLabel: "Search queues by name",
  /** The search box's placeholder. */
  searchPlaceholder: "Search queues",
  /** The spinner's text while the list loads. */
  loading: "Loading queues",
  /** The error's title when the list does not load. */
  loadError: "Could not load queues",
  /** The empty state's title when no queue matches the search. */
  noMatchTitle: "No queues match",
  /** The empty state's description when no queue matches; `search` is what the reader typed. */
  noMatchDescription: "No queue name contains “{search}”.",
  /** The empty state's title when there are no queues at all. */
  emptyTitle: "No queues yet",
  /** The empty state's description when there are no queues at all. */
  emptyDescription: "Queues appear here once a job is added to one.",
  /** The pager's name, read by screen readers. */
  pages: "Queue pages",
});

/** One queue's screen's messages. */
export const QUEUE_TEXT = defineMessages("jobs.queue", {
  /** The error's title when the queue does not load; `queue` is its name. */
  loadError: "Could not load the queue {queue}",
  /** The breadcrumb link back to the queue list. */
  breadcrumb: "Queues",
  /** The badge on a paused queue. */
  paused: "Paused",
  /** The header's job count; `total` is the number of jobs in the queue. */
  total: "{total, plural, one {# job} other {# jobs}}",
  /** When the counts were last read; the `time` tag is replaced by a relative time ("5 seconds ago"). */
  updated: "Updated <time></time>",
  /** The button that opens the add-job dialog. */
  addJob: "Add job",
  /** The button that opens the add-flow dialog. */
  addFlow: "Add flow",
  /** The jobs card's title. */
  jobs: "Jobs",
  /** The empty state's title when the caller may not list the queue's jobs. */
  jobsHiddenTitle: "Jobs hidden",
  /** The empty state's description when the caller may not list the queue's jobs. */
  jobsHiddenDescription: "You may not list this queue's jobs.",
  /** The details card's title, above the panels' tabs. */
  details: "Details",
  /** The panels' tab list's name, read by screen readers. */
  detailsTabs: "Queue details",
  /** The limits panel's tab. */
  panelLimits: "Limits",
  /** The spinner's text while the limits load. */
  loadingLimits: "Loading limits",
  /** The job defaults panel's tab. */
  panelJobDefaults: "Job defaults",
  /** The workers panel's tab. */
  panelWorkers: "Workers",
  /** The demand panel's tab. */
  panelDemand: "Demand",
  /** The summon panel's tab. */
  panelSummon: "Summon",
  /** The throughput panel's tab. */
  panelThroughput: "Throughput",
  /** The repeatables panel's tab. */
  panelRepeatables: "Repeatables",
});

/** The queue-wide actions' messages: pause, resume, drain, clean and retry-all. */
export const QUEUE_ACTIONS_TEXT = defineMessages("jobs.queueActions", {
  /** The actions' group name, read by screen readers. */
  group: "Queue actions",
  /** The pause button. */
  pause: "Pause",
  /** The toast after pausing; `queue` is the queue's name. */
  paused: "Paused {queue}",
  /** The error toast's title when pausing fails; `queue` is the queue's name. */
  pauseError: "Could not pause {queue}",
  /** The resume button. */
  resume: "Resume",
  /** The toast after resuming; `queue` is the queue's name. */
  resumed: "Resumed {queue}",
  /** The error toast's title when resuming fails; `queue` is the queue's name. */
  resumeError: "Could not resume {queue}",
  /** The button that opens the retry-all dialog. */
  retryAll: "Retry all…",
  /** The button that opens the clean dialog. */
  clean: "Clean…",
  /** The button that opens the drain dialog. */
  drain: "Drain…",
  /** The toast after draining; `count` is the number of jobs removed, `queue` the queue's name. */
  drained: "Drained {count, plural, one {# job} other {# jobs}} from {queue}",
  /** The drain dialog's title; `queue` is the queue's name. */
  drainTitle: "Drain {queue}?",
  /** The drain dialog's description. */
  drainDescription:
    "Removes every waiting job (and, if chosen, every delayed one). Running jobs are not touched. This cannot be undone.",
  /** The drain dialog's confirm button. */
  drainConfirm: "Drain",
  /** The drain dialog's confirm button while it works. */
  drainPending: "Draining…",
  /** The drain dialog's checkbox that also removes delayed jobs. */
  drainDelayed: "Also remove delayed jobs",
  /** The toast after cleaning; `count` is the number of jobs removed, `queue` the queue's name. */
  cleaned: "Cleaned {count, plural, one {# job} other {# jobs}} from {queue}",
  /** The clean toast's description; `ids` is the removed jobs' ids, comma-separated. */
  cleanRemoved: "Removed: {ids}",
  /** The clean dialog's title; `queue` is the queue's name. */
  cleanTitle: "Clean {queue}?",
  /** The clean dialog's description. */
  cleanDescription:
    "Removes jobs in one state that are older than the age you give, up to the limit. This cannot be undone.",
  /** The clean dialog's confirm button. */
  cleanConfirm: "Clean",
  /** The clean dialog's confirm button while it works. */
  cleanPending: "Cleaning…",
  /** The state field's label, in the clean and retry-all dialogs. */
  state: "State",
  /** The age field's label in the clean dialog. */
  olderThan: "Older than",
  /** The age field's placeholder: an example amount. */
  olderThanPlaceholder: "e.g. 7",
  /** The age unit field's label. */
  unit: "Unit",
  /** An age unit. */
  unitMinutes: "minutes",
  /** An age unit. */
  unitHours: "hours",
  /** An age unit. */
  unitDays: "days",
  /** The limit field's label, in the clean and retry-all dialogs. */
  limit: "Limit",
  /** The limit field's hint; `max` is the most the API takes. */
  limitHint: "At most {max, number}.",
  /** The limit field's error when the number is out of range; `max` is the most the API takes. */
  limitRange: "Between 1 and {max, number}.",
  /** The limit field's placeholder: an example amount. */
  limitPlaceholder: "e.g. 1000",
  /** The toast after retry-all; `count` is the number of jobs retried, `queue` the queue's name. */
  retried: "Retried {count, plural, one {# job} other {# jobs}} in {queue}",
  /** The retry-all toast's description when the API listed only the first ids; `ids` is those ids, comma-separated, `max` how many it lists. */
  retriedTruncated: "{ids} (ids of the first {max} only)",
  /** The retry-all dialog's title for Retrying (failed) jobs; `queue` is the queue's name. */
  retryAllTitleFailed: "Retry every retrying job in {queue}?",
  /** The retry-all dialog's title for dead jobs; `queue` is the queue's name. */
  retryAllTitleDead: "Retry every dead job in {queue}?",
  /** The retry-all dialog's title for completed jobs; `queue` is the queue's name. */
  retryAllTitleCompleted: "Retry every completed job in {queue}?",
  /** The retry-all dialog's description. */
  retryAllDescription:
    "Moves matching jobs back to waiting. It runs to completion before answering, which can take a while on a large queue.",
  /** The retry-all dialog's confirm button. */
  retryAllConfirm: "Retry all",
  /** The retry-all dialog's confirm button while it works. */
  retryAllPending: "Retrying… this can take a while",
  /** The job name field's label. */
  jobName: "Job name",
  /** The job name field's hint. */
  jobNameHint: "Optional: only jobs with exactly this name.",
  /** The job name field's placeholder: an example job name. */
  jobNamePlaceholder: "e.g. send-welcome-email",
  /** The failure reason field's label. */
  reason: "Failure reason contains",
  /** The failure reason field's hint; “ErrorName: message” is the shape of a failure reason. */
  reasonHint: "Optional: a plain substring of “ErrorName: message”.",
  /** The failure reason field's placeholder: an example error name. */
  reasonPlaceholder: "e.g. TimeoutError",
  /** The checkbox that resets the retried jobs' attempt counts. */
  resetAttempts: "Reset attempts",
  /** The notice when another retry-all is already running on the queue. */
  inProgress:
    "A retry-all is already running on this queue. Only one runs per queue at a time; wait for it to finish, then try again.",
});
