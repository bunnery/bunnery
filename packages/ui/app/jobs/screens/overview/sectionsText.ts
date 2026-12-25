/** The text of the Overview's Runners and Workers sections, kept apart so it loads with their chunk. */
import { defineMessages } from "../../../kit/i18n";

/** The Runners and Workers sections' messages. */
export const OVERVIEW_SECTIONS_TEXT = defineMessages("jobs.overviewSections", {
  /** What a runner's failed count means, as a column's hover text and a figure's hint. */
  failedMeans:
    "Runs that threw. Timeouts and kills are counted apart, so this is not the runner's lifetime failed count.",
  /** In place of a row's sparkline whose range is older than what is kept. */
  notKept: "not kept",
  /** In place of a row's sparkline that failed to load. */
  unavailable: "unavailable",
  /** A column header and a figure: runs started. */
  started: "Started",
  /** A column header and a figure: runs that succeeded. */
  succeeded: "Succeeded",
  /** A column header and a figure: runs or jobs that failed. */
  failed: "Failed",
  /** A column header and a figure: runs that timed out, then runs killed. */
  timedOutKilled: "Timed out / killed",
  /** A column header and a figure: runs going on now. */
  runningNow: "Running now",
  /** A column header and a figure: jobs completed. */
  completed: "Completed",

  /** The Runners section's title and its table's name. */
  runners: "Runners",
  /** The spinner's label while the runner analytics load. */
  loadingRunners: "Loading runner analytics",
  /** The error's title when the runner analytics fail to load. */
  runnersError: "Could not load runner analytics",
  /** The empty state's title when there is no runner. */
  noRunnersTitle: "No runners",
  /** The empty state's description when there is no runner. */
  noRunnersDescription:
    "This API reaches no runners, so there is nothing to chart. A runner with nothing in the range still gets a row of zeros.",
  /** The runner table's name column header. */
  columnRunner: "Runner",
  /** The runner table's sparkline column header. */
  columnRuns: "Runs over time",
  /** A runner link's hover text; `runner` is its id. */
  runnerLink: "{runner}: its runs, history and settings",
  /**
   * A runner's sparkline, read by screen readers. `runner` is its id,
   * `started` and `failed` formatted counts, `axis` the time axis described.
   */
  runnerSparkline: "{runner}: {started} started, {failed} failed, {axis}",
  /** The runner pager's name, read by screen readers. */
  runnerPages: "Runner pages",
  /** The notice when the runner list was cut short; `count` is how many are shown, `total` the formatted count of all. */
  runnersTruncated:
    "Showing the {count, plural, one {# busiest runner} other {# busiest runners}} of {total}, ranked by runs started in this range.",
  /** The name of the list of runner totals, read by screen readers. */
  runnerTotals: "Runner totals",
  /** The running-now figure's hint. */
  runningNowHint: "From the locks, right now — not a figure about the range.",
  /** The running-now figure's hint, when the runner list was cut short. */
  runningNowHintTruncated:
    "From the locks, right now — not a figure about the range. Beyond the runners listed it counts only this process's own.",
  /** Every runner's sparkline, read by screen readers; `started` and `failed` are formatted counts, `axis` the time axis described. */
  everyRunner: "Every runner: {started} started, {failed} failed, {axis}",
  /** The in-flight sparkline, read by screen readers; `axis` is the time axis described. */
  inFlight:
    "Runs in flight (derived from started minus finished, and drifting across the range boundary), {axis}",
  /** The note under the runner charts; `strong` wraps the stressed word. */
  inFlightNote:
    "The second line is <strong>derived</strong> from started minus finished; it drifts across the range boundary. “Running now” above is the honest instantaneous figure.",

  /** The Workers section's title and its table's name. */
  workers: "Workers",
  /** The spinner's label while the worker analytics load. */
  loadingWorkers: "Loading worker analytics",
  /** The error's title when the worker analytics fail to load. */
  workersError: "Could not load worker analytics",
  /** The empty state's title when there is no worker to show. */
  noWorkersTitle: "No workers to show",
  /** The empty state's description when there is no worker to show. */
  noWorkersDescription:
    "No worker is live, and none completed or failed anything over the range shown.",
  /** The worker table's key column header. */
  columnWorker: "Worker",
  /** The worker table's queue column header. */
  columnQueue: "Queue",
  /** The worker table's busyness column header. */
  columnBusy: "Busy",
  /** The worker table's sparkline column header. */
  columnJobs: "Jobs over time",
  /** A worker key link's hover text; `key` is the worker key. */
  workerLink: "Every instance of {key}, its settings and its numbers",
  /** A busyness cell's hover text when no heartbeat was sampled. */
  noSamples:
    "No heartbeat landed in this range, so nothing was sampled — not that it was idle.",
  /**
   * A worker key's sparkline, read by screen readers. `key` is the worker
   * key, `completed` and `failed` formatted counts, `axis` the time axis described.
   */
  workerSparkline: "{key}: {completed} completed, {failed} failed, {axis}",
  /** The worker pager's name, read by screen readers. */
  workerPages: "Worker pages",
  /** The notice when the worker list was cut short; `count` is how many are shown, `total` the formatted count of all. */
  workersTruncated:
    "Showing the {count, plural, one {# busiest worker key} other {# busiest worker keys}} of {total}, ranked by jobs completed in this range.",
  /** The name of the list of worker totals, read by screen readers. */
  workerTotals: "Worker totals",
  /** The figure of worker keys. */
  workerKeys: "Worker keys",
  /** The worker-keys figure's hint. */
  workerKeysHint: "Stable keys, not incarnations: a redeploy keeps one row.",
  /** Every worker's sparkline, read by screen readers; `completed` and `failed` are formatted counts, `axis` the time axis described. */
  everyWorker: "Every worker: {completed} completed, {failed} failed, {axis}",
  /** The note on what a worker row is. */
  rowsNote:
    "A row is a worker key that did work in this range or is live now — a stopped worker keeps its row while its counts are in range, and a live one with nothing to show has a row of zeros. It is not a list of running workers.",
});
