/**
 * The queues section's messages that a worker page shows too: the jobs
 * table, its filters and bulk actions, and the id lists and schedules
 * their toasts and panels read. Kept apart from `text.ts` so the workers
 * screen's chunk carries only these.
 */
import { defineMessages } from "../../../kit/i18n";

/** The jobs table's messages: state tabs, filters, rows, paging and bulk actions. */
export const JOBS_TABLE_TEXT = defineMessages("jobs.jobsTable", {
  /** The jobs section's name, read by screen readers. */
  section: "Jobs",
  /** The state tab that lists every state. */
  all: "All",
  /** The state tabs' name, read by screen readers. */
  states: "Job states",
  /** The spinner's text while the jobs load. */
  loading: "Loading jobs",
  /** The error's title when the jobs do not load. */
  loadError: "Could not load jobs",
  /** The pager's name, read by screen readers. */
  pages: "Job pages",
  /** The pager's hint on Previous and Next while walking the Waiting tab. */
  walkWaiting:
    "Walks from where this page ended, so no waiting job is skipped by the queue draining. A job promoted or retried into the queue while you page can land behind this point, and is then not on any page of this walk.",
  /** The pager's hint on Previous and Next while walking any other tab. */
  walkOther:
    "Walks from where this page ended, so no job is skipped by the list changing under you. A job that joins these states behind the point you have reached is not on any page of this walk.",
  /** The filter toolbar's name, read by screen readers. */
  filterGroup: "Filter jobs",
  /** The search box's label. */
  search: "Search",
  /** The search box's placeholder: what it matches. */
  searchPlaceholder: "id or name contains",
  /** The search box's hover text on a backend without a search index. */
  searchScans: "This backend has no search index: the API scans the queue.",
  /** The name filter's label. */
  names: "Names",
  /** The name filter's placeholder: how names are typed. */
  namesPlaceholder: "exact, comma-separated",
  /** The order select's label. */
  order: "Order",
  /** An order: the newest job first. */
  newestFirst: "Newest first",
  /** An order: the oldest job first. */
  oldestFirst: "Oldest first",
  /** The checkbox that asks the API to count the total. */
  countTotal: "Count total",
  /** The count-total checkbox's hint while it is on, where pages are otherwise sorted by creation time. */
  countTotalHint:
    "While counting, a one-state tab keeps its own order, not creation order.",
  /** The button that applies the filters. */
  apply: "Apply",
  /** The toast after a bulk retry; `done` is how many were retried, `skipped` how many were not. */
  retriedReport: "Retried {done, number}, skipped {skipped, number}",
  /** The toast after a bulk promote; `done` is how many were promoted, `skipped` how many were not. */
  promotedReport: "Promoted {done, number}, skipped {skipped, number}",
  /** The toast after a bulk remove; `done` is how many were removed, `skipped` how many were not. */
  removedReport: "Removed {done, number}, skipped {skipped, number}",
  /** A bulk toast's description; `ids` is the skipped jobs' ids, comma-separated. */
  skippedIds: "Skipped: {ids}",
  /** The error toast's title when a bulk retry fails. */
  retryError: "Could not retry the jobs",
  /** The error toast's title when a bulk promote fails. */
  promoteError: "Could not promote the jobs",
  /** The empty state's title when the page has no jobs. */
  emptyTitle: "No jobs",
  /** The empty state's description when the page has no jobs. */
  emptyDescription: "No job in this queue matches the state and filters.",
  /** The bulk bar's name, read by screen readers. */
  bulkGroup: "Bulk actions",
  /** How many jobs are selected; `count` is the number. */
  selected: "{count, plural, one {# job} other {# jobs}} selected",
  /** How many jobs are selected, at the most one action takes; `count` is the number, `max` that most. */
  selectedAtCap:
    "{count, plural, one {# job} other {# jobs}} selected (the most one action takes: {max, number})",
  /** The checkbox that resets the retried jobs' attempt counts. */
  resetAttempts: "Reset attempts",
  /** The button that retries the selected jobs. */
  retrySelected: "Retry selected",
  /** The button that promotes the selected jobs. */
  promoteSelected: "Promote selected",
  /** The button that opens the remove confirmation. */
  removeSelected: "Remove selected…",
  /** The button that clears the selection. */
  clearSelection: "Clear selection",
  /** The table's name, read by screen readers; `queue` is the queue's name. */
  tableLabel: "Jobs in {queue}",
  /** The header checkbox's name, read by screen readers. */
  selectAll: "Select all jobs on this page",
  /** A row checkbox's name, read by screen readers; `id` is the job's id. */
  selectJob: "Select job {id}",
  /** A column header: the job's id. */
  colId: "Id",
  /** A column header: the job's name. */
  colName: "Name",
  /** A column header: the job's state. */
  colState: "State",
  /** A column header: attempts made out of the most allowed. */
  colAttempts: "Attempts",
  /** A column header: the job's priority. */
  colPriority: "Priority",
  /** A column header: when the job was added. */
  colCreated: "Created",
  /** A column header: when the job's last attempt started. */
  colProcessed: "Processed",
  /** A column header: the worker that ran the job's last attempt. */
  colProcessedBy: "Processed by",
  /** The "Processed by" header's hover text. */
  colProcessedByHint: "The worker that ran the job's last attempt",
  /** A column header: when the job finished. */
  colFinished: "Finished",
  /** A column header: the job's failure message. */
  colFailure: "Failure",
  /** The copy button's visible text. */
  copy: "Copy",
  /** The copy button's name, read by screen readers; `id` is the job's id. */
  copyId: "Copy job id {id}",
  /** The remove confirmation's title; `count` is the number of jobs. */
  removeTitle: "Remove {count, plural, one {# job} other {# jobs}}?",
  /** The remove confirmation's description. */
  removeDescription:
    "Removes the selected jobs for good. Running jobs are skipped.",
  /** The remove confirmation's button. */
  removeConfirm: "Remove",
  /** The remove confirmation's button while it works. */
  removePending: "Removing…",
  /** The "Processed by" cell's hover text when no worker is recorded. */
  noWorker:
    "No worker recorded: the job was never claimed, or was claimed before this backend recorded who ran a job.",
  /** The "Processed by" cell's hover text when only the worker's incarnation is recorded; `id` is that incarnation's id. */
  incarnationOnly: "Worker incarnation {id} (no stable key recorded)",
  /** The "Processed by" cell's hover text; `key` is the worker's stable key, `id` its incarnation's id. */
  workerKey: "{key} (incarnation {id})",
});

/** The messages of the queues section's text helpers: id lists in toasts and a series' schedule. */
export const QUEUE_FORMAT_TEXT = defineMessages("jobs.queueFormat", {
  /** A capped id list; `ids` is the first ids, comma-separated, `rest` how many more there are. */
  idsMore: "{ids} and {rest, number} more",
  /** A series' fixed interval; `interval` is a compact duration (`5m`, `1h 30m`). */
  every: "every {interval}",
});
