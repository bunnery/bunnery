/** The runners section's text: the list, one runner's screen, a run's record, the run history and a run's log. */
import { defineMessages } from "../../../kit/i18n";

/**
 * The keys of a catalogue's messages that take no argument and no tag, so a
 * table of them can be shown with a bare `t(key)`.
 */
export type PlainKey<C extends { messages: Readonly<Record<string, string>> }> =
  {
    [K in keyof C["messages"] & string]: C["messages"][K] extends
      `${string}{${string}` | `${string}<${string}`
      ? never
      : K;
  }[keyof C["messages"] & string];

/** The runner list's messages (`/runners`). */
export const RUNNERS_TEXT = defineMessages("jobs.runners", {
  /** The page's heading. */
  title: "Runners",
  /** The empty state's title when the caller may not list runners. */
  deniedTitle: "Nothing to show",
  /** The empty state's description when the caller may not list runners. */
  deniedDescription: "You may not list runners on this API.",
  /** The badge of a runner registered in the API's own process. */
  local: "Local",
  /** The badge of a runner registered in another process. */
  otherProcess: "Other process",
  /** The hover text of the "Other process" badge. */
  otherProcessHint:
    "Registered by another process: its name shows on its own screen.",
  /** The status badge of a runner of another process whose shared state says paused. */
  paused: "Paused",
  /** The hover text of the "Paused" badge. */
  pausedHint:
    "Paused through the shared state: its owner skips scheduled runs.",
  /** The status badge of a runner of another process that is not paused. */
  active: "Active",
  /** The hover text of the "Active" badge. */
  activeHint: "Not paused. Its lifecycle status shows only in its own process.",
  /** The badge of a runner with a run executing now. */
  inFlight: "Run in flight",
  /** The hover text of the "Run in flight" badge. */
  inFlightHint:
    "A run holds this runner's lock right now, in whichever process.",
  /** The search toolbar's name, read by screen readers. */
  search: "Runner search",
  /** The filter box's label, read by screen readers. */
  filterLabel: "Filter runners by id or name",
  /** The filter box's placeholder. */
  filterPlaceholder: "Filter runners",
  /** The spinner while the list loads. */
  loading: "Loading runners",
  /** The error's title when the list cannot be read. */
  loadError: "Could not load runners",
  /** The empty state's title when no runner is registered. */
  emptyTitle: "No runners yet",
  /** The empty state's description when no runner is registered. */
  emptyDescription:
    "Runners appear here once a process registers one in this namespace.",
  /** The empty state's title when the filter matches nothing. */
  noMatchTitle: "No runners match",
  /** The empty state's description when the filter matches nothing; `filter` is the text typed. */
  noMatchDescription: "No runner id or name contains “{filter}”.",
  /** The table's name, read by screen readers. */
  table: "Runners",
  /** The runner column's heading. */
  colRunner: "Runner",
  /** The column saying which process registered the runner. */
  colWhere: "Where",
  /** The status column's heading. */
  colStatus: "Status",
  /** The pager's name, read by screen readers. */
  pages: "Runner pages",
  /**
   * The count under the table. `local` is the number of runners registered
   * here, `other` the number registered in other processes; `filtered` is
   * `yes` while a filter hides some, and `shown` is then how many it shows.
   */
  count:
    "{local, plural, one {# local runner} other {# local runners}}, {other, plural, one {# runner} other {# runners}} in other processes{filtered, select, yes { ({shown} shown)} other {}}",
});

/** One runner's screen (`/runners/:runner`): its badges, its summary, its counters and its cards. */
export const RUNNER_TEXT = defineMessages("jobs.runner", {
  /** The status badge of a runner registered but not started. */
  statusIdle: "Idle",
  /** The hover text of the "Idle" badge. */
  statusIdleHint:
    "Registered but not started in its process: nothing is scheduled there.",
  /** The status badge of a started runner. */
  statusRunning: "Running",
  /** The hover text of the "Running" badge. */
  statusRunningHint:
    "Started: its schedule is armed and triggers are accepted.",
  /** The status badge of a paused runner. */
  statusPaused: "Paused",
  /** The hover text of the "Paused" badge. */
  statusPausedHint:
    "Paused everywhere: scheduled and manual runs do not start.",
  /** The status badge of a stopped runner. */
  statusStopped: "Stopped",
  /** The hover text of the "Stopped" badge. */
  statusStoppedHint: "Stopped in its process: it takes no more triggers.",
  /** The badge of a runner with a run executing now. */
  inFlight: "Run in flight",
  /** The hover text of the "Run in flight" badge. */
  inFlightHint:
    "A run is executing somewhere right now (the runner's lock or active runs say so).",
  /** The badge of an unpaused runner registered in another process. */
  active: "Active",
  /** The hover text of the "Active" badge. */
  activeHint:
    "Not paused. Its owner's own status shows only on the owner's API.",
  /** The schedule of a runner with none. */
  scheduleNone: "None: runs only when triggered",
  /** A cron schedule with a time zone; `cron` is the expression, `tz` the zone's name. */
  scheduleCronZone: "Cron {cron} in {tz}",
  /** A cron schedule without a time zone; `cron` is the expression. */
  scheduleCronLocal: "Cron {cron} in the owner's local time",
  /** An interval schedule without an anchor; `every` is the interval, such as `30s`. */
  scheduleEvery: "Every {every}, from when it started",
  /** An interval schedule with an anchor; `every` is the interval, `anchor` a UTC instant. */
  scheduleEveryAligned: "Every {every}, aligned to {anchor}",
  /** A one-off schedule; `at` is a UTC instant. */
  scheduleAt: "Once, at {at}",
  /** A concurrency cap that is absent. */
  unlimited: "unlimited",
  /** Queueing from a runner of another process, which says only the cap; `max` is the cap. */
  queueUpTo: "up to {max, number}",
  /** A runner that does not queue triggers while busy. */
  queueNo: "No",
  /** A runner that queues triggers, with no cap. */
  queueYes: "Yes",
  /** A runner that queues triggers, up to `max` of them. */
  queueYesUpTo: "Yes, up to {max, number}",
  /** The note on the screen of a runner registered in another process. */
  nonLocalNote:
    "This runner is registered by another process; changes are adopted at its owner's next sync.",
  /** The counter tile of successful runs. */
  statSuccess: "Success",
  /** The counter tile of failed runs. */
  statFailed: "Failed",
  /** The counter tile of runs that timed out. */
  statTimeout: "Timed out",
  /** The counter tile of killed runs. */
  statKilled: "Killed",
  /** The counter tile of skipped triggers. */
  statSkipped: "Skipped",
  /** The counter tile of queued triggers. */
  statQueued: "Queued",
  /** The counter tile of every run. */
  statTotal: "Total",
  /** The counters' name, read by screen readers. */
  stats: "Runs by outcome",
  /** The title shown when the caller may not read this runner. */
  hiddenTitle: "Runner hidden",
  /** The description shown when the caller may not read this runner and the API gave no reason. */
  hiddenDescription: "You may not read this runner.",
  /** The link back to the runner list. */
  back: "Back to runners",
  /** The title shown when no runner has the id. */
  notFoundTitle: "Runner not found",
  /** The description shown when no runner has the id; `id` is the id asked for. */
  notFoundDescription:
    "There is no runner <code>{id}</code> in this namespace. It may have been unregistered, or its process has not started yet.",
  /** A summary row's label: the runner's namespace. */
  namespaceLabel: "Namespace",
  /** A summary row's label: whether the runner is registered in the API's process. */
  registeredHere: "Registered here",
  /** The "Registered here" value for a runner registered in the API's process. */
  registeredYes: "Yes (local)",
  /** The "Registered here" value for a runner registered in another process. */
  registeredNo: "No (another process)",
  /** A summary row's label: the file the runner runs. */
  file: "File",
  /** A summary row's label: the runner's schedule. */
  schedule: "Schedule",
  /** A summary row's label: when it runs next. */
  nextRun: "Next run",
  /** The "Next run" value when nothing is scheduled. */
  notScheduled: "Not scheduled",
  /** The hint under "Next run" when this process's ticker differs; `<time>` is where the relative time goes. */
  ticker: "This process's ticker: <time></time>",
  /** A summary row's label: where runs execute. */
  executionMode: "Execution mode",
  /** A remote runner's execution mode, in the summary. */
  executionModeRemote: "Remote",
  /** The hint under a remote runner's execution mode. */
  executionModeRemoteHint:
    "Its runs happen on a remote executor, in the handler it registered under this runner's id. Set by how the runner was made; no override moves it.",
  /** A summary row's label: whether runs may overlap. */
  runMode: "Run mode",
  /** A summary row's label: whether triggers queue while it is busy. */
  queuesTriggers: "Queues triggers",
  /** A summary row's label: the concurrency cap. */
  maxConcurrency: "Max concurrency",
  /** A summary row's label: where the schedule fires. */
  scheduleScope: "Schedule scope",
  /** A summary row's label: which settings are overridden from the API. */
  settingsOverride: "Settings override",
  /** A summary row's label: how many triggers wait. */
  queuedTriggers: "Queued triggers",
  /** A summary row's label: the run holding the runner's lock. */
  runningOn: "Running on",
  /**
   * The "Running on" value. `runId` is the run's id; `hasHost` is `yes` when
   * `host` names its host; `hasPid` is `yes` when `pid` is its process id;
   * `<time>` is where the relative time it started goes.
   */
  runningOnValue:
    "<code>{runId}</code>{hasHost, select, yes { on {host}} other {}}{hasPid, select, yes { (pid {pid})} other {}}, since <time></time>",
  /** A summary row's label: when the runner's state last changed. */
  updated: "Updated",
  /** A summary row's label: the runner's last error. */
  lastError: "Last error",
  /** The "Last error" value; `name` is the error's name, `message` its message. */
  lastErrorValue: "<strong>{name}</strong>: {message}",
  /** The badge of a runner registered in another process. */
  otherProcess: "Other process",
  /** The summary card's title. */
  cardSummary: "Summary",
  /** The counters card's title. */
  cardStats: "Stats",
  /** A remote runner's card of its remote executor. */
  cardTarget: "Target",
  /** The Target card's row label: the runners the executor runs. */
  targetNames: "Runs runners",
  /** The Target card, while the executor has not answered this runner. */
  targetPending:
    "The executor has not answered this runner yet: what it is and how it is doing are known after its first run.",
  /** The card of the runs in flight in this process, and its list's name. */
  cardActiveRuns: "Active runs",
  /** The active runs card when nothing runs. */
  noActiveRuns: "Nothing is running in this process.",
  /** The last run card's title. */
  cardLastRun: "Last run",
  /** The last run card when the runner has never run. */
  noLastRun: "This runner has not run yet.",
  /** The breadcrumb's name, read by screen readers. */
  breadcrumb: "Breadcrumb",
  /** The breadcrumb link to the runner list. */
  crumbRunners: "Runners",
  /** The banner's title when a refresh fails. */
  refreshError: "Could not refresh this runner",
  /** The error's title when the runner cannot be read. */
  loadError: "Could not load the runner",
  /** The spinner while the runner loads. */
  loading: "Loading the runner",
});

/** A run's record: its outcome, what started it, and the rows of its details. */
export const RUN_RECORD_TEXT = defineMessages("jobs.runRecord", {
  /** A run's outcome: executing now. */
  statusRunning: "Running",
  /** A run's outcome: it succeeded. */
  statusSuccess: "Success",
  /** A run's outcome: it failed. */
  statusFailed: "Failed",
  /** A run's outcome: it ran out of time. */
  statusTimeout: "Timed out",
  /** A run's outcome: it was killed. */
  statusKilled: "Killed",
  /** What started a run: its schedule. */
  sourceSchedule: "Schedule",
  /** What started a run: a trigger by hand. */
  sourceManual: "Manual",
  /** What started a run: a trigger that waited in the queue. */
  sourceQueued: "Queued trigger",
  /** What started a run: a resume that asked for one. */
  sourceResume: "Resume",
  /** A details row's label: the run's id. */
  runId: "Run id",
  /** The copy button's name, read by screen readers; `runId` is the run's id. */
  copyRunId: "Copy run id {runId}",
  /** A details row's label: the run's outcome. */
  status: "Status",
  /** A details row's label: which attempt this is. */
  attempt: "Attempt",
  /** A details row's label: what started the run. */
  source: "Source",
  /** A details row's label: the execution mode it ran in. */
  execution: "Execution",
  /** The execution row's value for a run on a remote executor. */
  executionRemote: "Remote",
  /** A details row's label: the host and process it ran in. */
  where: "Where",
  /** The "Where" value with both; `host` is the host's name, `pid` the process id. */
  whereHostPid: "{host}, pid {pid}",
  /** The "Where" value with only a process id; `pid` is the process id. */
  wherePid: "pid {pid}",
  /** A details row's label: when it started. */
  started: "Started",
  /** A details row's label: when it finished. */
  finished: "Finished",
  /** A details row's label: how long it took. */
  duration: "Duration",
  /** A details row's label: the process's exit code. */
  exitCode: "Exit code",
  /** A details row's label: the signal that ended the process. */
  signal: "Signal",
  /** A details row's label: whether the run outlived the process that owned it. */
  detached: "Detached",
  /** The "Detached" value when it did. */
  detachedYes: "Yes: it outlived its owner",
  /** The "Detached" value when it did not. */
  detachedNo: "No",
  /** The error view's name, read by screen readers; `runId` is the run's id. */
  errorLabel: "Error of run {runId}",
  /** The result view's name, read by screen readers; `runId` is the run's id. */
  resultLabel: "Result of run {runId}",
});

/** The runner's run history card. */
export const RUNNER_HISTORY_TEXT = defineMessages("jobs.runnerHistory", {
  /** The disclosure's name, read by screen readers, while closed; `runId` is the run's id. */
  showRun: "Show run {runId}",
  /** The disclosure's name, read by screen readers, while open; `runId` is the run's id. */
  hideRun: "Hide run {runId}",
  /** The log button while the run's log is open. */
  hideLog: "Hide log",
  /** The log button while the run's log is closed. */
  log: "Log",
  /** The hover text of the dropped-lines badge; `count` is the number of lines dropped. */
  droppedHint:
    "{count, plural, one {# line} other {# lines}} of this run's log went to the log's cap, oldest first.",
  /** The dropped-lines badge; `count` is the number of lines dropped. */
  dropped: "{count, plural, one {# line} other {# lines}} dropped",
  /** The card's title. */
  title: "History",
  /** The hover text of the disabled clear button when there is no run. */
  noRunsToClear: "No runs to clear.",
  /** The button that opens the clear history dialog. */
  clear: "Clear history…",
  /** The page size select's label. */
  runsShown: "Runs shown",
  /** The spinner while the history loads. */
  loading: "Loading the history",
  /** The banner's title when the history cannot be read. */
  loadError: "Could not load the history",
  /** The empty state's title when the runner has never run. */
  emptyTitle: "No runs yet",
  /** The empty state's description when the runner has never run. */
  emptyDescription: "Runs show here, newest first, once this runner has run.",
  /** The empty state's title when the page starts past the last run. */
  pastEndTitle: "No runs on this page",
  /** The empty state's description when the page starts past the last run. */
  pastEndDescription:
    "This page starts past the end of the history. Go back for the runs it holds.",
  /** The table's name, read by screen readers. */
  table: "Run history",
  /** The disclosure column's heading, read by screen readers. */
  colDetails: "Details",
  /** The start column's heading. */
  colStarted: "Started",
  /** The outcome column's heading. */
  colStatus: "Status",
  /** The source column's heading. */
  colSource: "Source",
  /** The attempt column's heading. */
  colAttempt: "Attempt",
  /** The duration column's heading. */
  colDuration: "Duration",
  /** The run id column's heading. */
  colRunId: "Run id",
  /** The log column's heading. */
  colLog: "Log",
  /** The note when the link opens the log of a run not on this page; `runId` is the run's id. */
  openLogOffPage:
    "The log this link opens belongs to run {runId}, which is not on this page — it is further back in the history, or gone.",
  /** The button that closes that log. */
  closeLog: "Close log",
  /** The pager's name, read by screen readers. */
  pages: "History pages",
});

/** A run's captured output, and the notes on what it shows. */
export const RUN_LOGS_TEXT = defineMessages("jobs.runLogs", {
  /** The hover text of a line's cut marker. */
  truncatedHint:
    "Capture cut this line at its 8 KiB limit, so it is shorter than what the run printed.",
  /** A line's cut marker. */
  cut: "cut at 8 KiB",
  /** The stream filter's label. */
  stream: "Stream",
  /** The stream filter's empty choice. */
  streamPlaceholder: "Choose a stream",
  /** The stream filter's choice of every stream. */
  everyStream: "Every stream",
  /** How the `log` stream (the runner's own logger) is named. */
  streamLog: "logger",
  /** The log's name, read by screen readers; `runId` is the run's id. */
  region: "Log of run {runId}",
  /** The lines' name, read by screen readers; `runId` is the run's id. */
  lines: "Log lines of run {runId}",
  /** The empty state's title when the API keeps no run logs. */
  notRetainedTitle: "Run logs are not retained",
  /** The empty state's description when the API keeps no run logs and gave no reason. */
  notRetainedDescription:
    "This API keeps no run logs at all, so there is none for this run to read. That is not the same as a run that logged nothing.",
  /** The empty state's title when the runner has no record of the run. */
  noLogTitle: "No log for this run",
  /** The empty state's description when the runner has no record of the run. */
  noLogDescription:
    "This runner has no record of the run: either it never ran here, or it has aged out of the runs this runner keeps, and its log went with it.",
  /** The banner's title when the log cannot be read. */
  loadError: "Could not load the run log",
  /** The spinner while the log loads. */
  loading: "Loading the run log",
  /** The banner's title when a refresh of the log fails. */
  refreshError: "Could not refresh the run log",
  /** An empty log of a run still going, filtered to one stream. */
  emptyStreamLive: "Nothing on this stream yet.",
  /** An empty log of a finished run, filtered to one stream. */
  emptyStreamDone: "This run logged nothing on this stream.",
  /** An empty log of a run still going. */
  emptyLive: "Nothing logged yet.",
  /** An empty log of a finished run. */
  emptyDone:
    "This run logged nothing. A 200 with no lines means the log is kept and empty, not that it is missing.",
  /** The note when the run's cap dropped lines; `count` is how many. */
  dropped:
    "{count, plural, one {# earlier line} other {# earlier lines}} dropped: this run's log keeps its most recent lines only (1,000 lines and 1 MiB per run by default). The count is the run's own, whatever this filter shows.",
  /** The note while a cap trims the log. */
  capped:
    "A cap is trimming this log now: its oldest lines go as new ones arrive.",
  /** The note when this view let lines go; `count` is how many, `max` how many it keeps. */
  trimmed:
    "{count, plural, one {# earlier line} other {# earlier lines}} left this view, which keeps the last {max, number}. Reopen the log to read from the start of what is kept.",
  /** The note on a live run's log followed by polling; `seconds` is the poll's period. */
  followingPoll:
    "Following this run: re-read every {seconds} s. Live updates are not reaching this view, so this is a poll. While the run is going, its history row shows no line count yet: the lines here are the count.",
  /**
   * The note on a live run's log followed by the live socket; `hint` is the
   * shortest time between two notices, `poll` the fallback poll's period, both in seconds.
   */
  followingLive:
    "Following this run: each time its log grows the live socket says so (at most every {hint} s), and the new lines are read at once. A re-read every {poll} s is the fallback, in case a notice goes missing. While the run is going, its history row shows no line count yet: the lines here are the count.",
  /** What capture sees and what it never does, shown under every run's log. */
  captureGap:
    "A run's console output is captured whichever way it runs: console.log, info and debug as stdout, warn and error as stderr, beside its ctx.log() lines. Output written by native code, by a program the run launched with its own output, or, in a worker or in-process run, straight to process.stdout or process.stderr is not captured here.",
  /** That a stored line may not read as printed; `replacement` is the text that replaces a secret. */
  redaction:
    "Values that look like secrets are replaced with {replacement} before a line is stored, by default, so some lines may not read exactly as the run printed them.",
  /** A finished run whose record says it logged no line. */
  noLogs: "This run logged nothing.",
  /** The button that closes a run's log. */
  hideLog: "Hide log",
  /** The button that opens a run's log. */
  showLog: "Show log",
});
