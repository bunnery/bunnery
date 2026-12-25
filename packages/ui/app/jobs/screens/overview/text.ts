/** The Overview screen's text: its header, the Jobs card and the Queues card. */
import { defineMessages } from "../../../kit/i18n";

/** The Overview screen's messages. */
export const OVERVIEW_TEXT = defineMessages("jobs.overview", {
  /** The page's heading. */
  title: "Overview",
  /** The page-wide range control's name, shown while one range applies to every section. */
  rangeEvery: "Range for every section",
  /** The checkbox that makes one range apply to every section. */
  applyToPage: "Apply date filter to page",
  /** The hint under that checkbox. */
  applyToPageHint:
    "One range for every section, so the numbers are comparable. Off: each section has its own.",
  /** The Jobs card's own range control's name. */
  rangeJobs: "Jobs range",
  /** The Queues card's own range control's name. */
  rangeQueues: "Queues range",
  /** The Runners section's own range control's name. */
  rangeRunners: "Runners range",
  /** The Workers section's own range control's name. */
  rangeWorkers: "Workers range",
  /** The empty state's title, when the caller may read neither metrics nor queues. */
  nothingTitle: "Nothing to show",
  /** The empty state's description, when the caller may read neither metrics nor queues. */
  nothingDescription: "You may not read metrics or list queues on this API.",

  /** The Jobs card's title. */
  jobs: "Jobs",
  /** The spinner's label while the overview loads. */
  loadingOverview: "Loading the overview",
  /** The error's title when the overview fails to load. */
  overviewError: "Could not load the overview",
  /** The error's title when the jobs analytics series fails to load. */
  analyticsError: "Could not load job analytics",
  /**
   * The whole namespace's sparkline, read by screen readers. `completed` and
   * `failed` are formatted counts; `resolution` names the buckets' size.
   */
  sparklineEvery:
    "Every queue: {completed} completed, {failed} failed, in {resolution}",
  /** The name of the list of per-state counts, read by screen readers. */
  byState: "Jobs by state",
  /** The name of the list of totals, read by screen readers. */
  totals: "Totals",
  /** The tile of every job's count. */
  totalJobs: "Total jobs",
  /** The tile of the queue count; also the Queues card's title and its table's name. */
  queues: "Queues",
  /** The queue tile's hint; `paused` is the formatted count of paused queues. */
  paused: "{paused} paused",
  /** The tile of the worker count. */
  workers: "Workers",
  /** The notice when the totals were cut short; `count` is how many queues they cover. */
  truncatedTotals:
    "These totals cover only the first {count, plural, one {# queue} other {# queues}}: the API summarises at most that many.",
  /** The range band's title and its name for screen readers. */
  rangeTitle: "Over the range",
  /** Beside the range band's title; `resolution` names the buckets' size. */
  rangeResolution: "in {resolution}",
  /** The range band's group of jobs finished in the range, named only beside the added group. */
  finishedInRange: "Finished in range",
  /** The range band's count of jobs completed in the range. */
  completed: "Completed",
  /** The range band's count of failed attempts (not failed jobs) in the range. */
  failedAttempts: "Failed attempts",

  /** The queue filter's label, read by screen readers. */
  filterLabel: "Filter queues by name",
  /** The queue filter's placeholder. */
  filterPlaceholder: "Filter queues",
  /** The spinner's label while the queues load. */
  loadingQueues: "Loading queues",
  /** The error's title when the queues fail to load. */
  queuesError: "Could not load queues",
  /** The empty state's title when no queue matches the filter. */
  noMatchTitle: "No queues match",
  /** The empty state's description when no queue matches; `search` is the filter typed. */
  noMatchDescription: "No queue name contains “{search}”.",
  /** The empty state's title when there is no queue at all. */
  noQueuesTitle: "No queues yet",
  /** The empty state's description when there is no queue at all. */
  noQueuesDescription: "Queues appear here once a job is added to one.",
  /** The queue pager's name, read by screen readers. */
  queuePages: "Queue pages",
  /** The notice when the queue list was cut short; `count` is how many are shown. */
  queuesTruncated:
    "Showing the first {count, plural, one {# queue} other {# queues}}. More exist; narrow the filter to find the others.",
  /** The queue table's name column header. */
  columnQueue: "Queue",
  /** The queue table's total column header. */
  columnTotal: "Total",
  /** The queue table's demand column header. */
  columnDemand: "Demand",
  /** The demand column header's hover text. */
  demandHint:
    "Work a worker could claim now: waiting, due now and stalled; 0 while the queue is paused. What a scaler polls. ≥ marks a lower bound, ≈ an approximate figure. Open a queue's Demand panel for the rest.",
  /** The queue table's throughput column header. */
  columnThroughput: "Throughput",
  /** The badge beside a paused queue's name. */
  pausedBadge: "Paused",
  /** A demand cell's name while the demand read is in flight, read by screen readers. */
  loadingDemand: "Loading demand",
  /** A demand cell's hover text for a queue the demand read left out. */
  demandOmitted: "The demand read did not include this queue.",
  /** A paused queue's demand cell hover text, before the figure's own hint. */
  demandPaused: "Paused: a paused queue demands nothing.",
  /**
   * A queue's sparkline, read by screen readers. `queue` is its name,
   * `completed` and `failed` formatted counts, `resolution` the buckets' size.
   */
  sparklineQueue:
    "{queue}: {completed} completed, {failed} failed, in {resolution}",
  /** In place of a sparkline whose range is older than what is kept. */
  notKept: "not kept",
  /** In place of a sparkline or a demand figure that failed to load. */
  unavailable: "unavailable",
});
