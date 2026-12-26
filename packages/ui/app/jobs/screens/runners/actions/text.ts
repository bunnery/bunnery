/** A runner's actions' text: the buttons, the dialogs, their toasts and the explanations of a refused write. */
import { defineMessages } from "../../../../kit/i18n";

/** The action buttons, the resume, kill, reset stats and clear history dialogs, and the explanations of a refused write. */
export const RUNNER_ACTIONS_TEXT = defineMessages("jobs.runnerActions", {
  /** The buttons' group name, read by screen readers. */
  group: "Runner actions",
  /** The button that opens the trigger dialog. */
  trigger: "Trigger…",
  /** The button that pauses the runner. */
  pause: "Pause",
  /** The button that opens the resume dialog. */
  resume: "Resume…",
  /** The button that opens the schedule editor. */
  reschedule: "Reschedule…",
  /** The button that opens the settings editor. */
  settings: "Settings…",
  /** The button that opens the reset stats dialog. */
  resetStats: "Reset stats…",
  /** The button that opens the kill dialog. */
  kill: "Kill…",
  /** The note beside the buttons of a runner registered in another process. */
  nonLocalHint:
    "Registered in another process: kill and reset stats are only available from the API of the process that runs it, and other changes reach it at its next sync.",
  /** The toast once a runner of this process is paused; `runner` is its id. */
  paused: "Paused {runner}",
  /** The toast once a runner of another process is paused; `runner` is its id. */
  pausedRemote: "Paused {runner}; its owner stops at its next sync",
  /** The toast when pausing fails; `runner` is its id. */
  pauseError: "Could not pause {runner}",
  /**
   * The toast once the runner is resumed. `runner` is its id; `now` is `yes`
   * when a run was asked for too; `remote` is `yes` for a runner registered
   * in another process.
   */
  resumed:
    "Resumed {runner}{now, select, yes { and asked for a run} other {}}{remote, select, yes {; its owner picks it up at its next sync} other {}}",
  /** The resume dialog's title; `runner` is its id. */
  resumeTitle: "Resume {runner}?",
  /** The resume dialog's description. */
  resumeDescription:
    "Scheduled and manual runs start again, everywhere the runner is registered.",
  /** The resume dialog's confirm button. */
  resumeConfirm: "Resume",
  /** The resume dialog's confirm button while it works. */
  resumePending: "Resuming…",
  /** The resume dialog's checkbox that asks for a run too. */
  resumeTriggerNow: "Also trigger a run now",
  /** The toast when no run was there to kill; `runner` is its id. */
  killNone: "No run was active on {runner}",
  /** The toast once runs are killed; `count` is how many, `runner` the runner's id. */
  killed: "Killed {count, plural, one {# run} other {# runs}} on {runner}",
  /** The toast once a kill is asked for; `count` is how many runs, `runner` the runner's id. */
  killRequested:
    "Kill requested for {count, plural, one {# run} other {# runs}} on {runner}",
  /** The kill dialog's title; `runner` is its id. */
  killTitle: "Kill runs of {runner}?",
  /** The kill dialog's description. */
  killDescription:
    "Stops the chosen run (or every active run) in this process: it is asked to close, then killed once its timeouts pass. The runs are recorded as killed.",
  /** The kill dialog's confirm button. */
  killConfirm: "Kill",
  /** The kill dialog's confirm button while it waits for the runs to settle. */
  killWaitingPending: "Waiting for the runs to settle…",
  /** The kill dialog's confirm button while it works. */
  killPending: "Killing…",
  /** The run picker's label. */
  killRun: "Run",
  /** The run picker's empty choice. */
  killRunPlaceholder: "Choose a run",
  /** The run picker's choice of every active run; `count` is how many there are. */
  killEvery: "Every active run ({count})",
  /** A run in the run picker; `runId` is its id, `source` what started it, `attempt` its attempt. */
  killRunOption: "{runId} ({source}, attempt {attempt})",
  /** The checkbox that skips the gentle close. */
  killForce: "Force",
  /** The hint under "Force". */
  killForceHint:
    "Skip straight to the end of the kill escalation instead of asking the run to close first.",
  /** The reason field's label. */
  killReason: "Reason",
  /** The reason field's hint; `max` is the longest reason accepted. */
  killReasonHint: "Optional, recorded on the run. At most {max} characters.",
  /** The reason field's error when it is too long; `max` is the longest reason accepted. */
  killReasonTooLong: "At most {max} characters.",
  /** The reason field's placeholder. */
  killReasonPlaceholder: "e.g. Stuck on a remote call since 09:00",
  /** The checkbox that waits for the runs to stop. */
  killWait: "Wait until the runs have settled",
  /** The hint under that checkbox. */
  killWaitHint:
    "Answer only once they have stopped. This can take the runner's closeTimeout plus killTimeout.",
  /** The note while the dialog waits for the runs to stop. */
  killWaiting:
    "Waiting for the runs to settle. This can take the runner's closeTimeout plus killTimeout.",
  /** The toast once the counters are reset; `runner` is its id. */
  resetDone: "Reset the stats of {runner}",
  /** The reset stats dialog's title; `runner` is its id. */
  resetTitle: "Reset the stats of {runner}?",
  /** The reset stats dialog's description. */
  resetDescription:
    "Sets every lifetime counter (success, failed, timeout, killed, skipped, queued, total) back to zero, for every process. History is kept. This cannot be undone.",
  /** The reset stats dialog's confirm button. */
  resetConfirm: "Reset stats",
  /** The reset stats dialog's confirm button while it works. */
  resetPending: "Resetting…",
  /** The toast once the history is cleared; `removed` is how many runs went. */
  cleared: "Cleared {removed, plural, one {# run} other {# runs}}",
  /** The toast once the history is cleared with runs in progress kept; `removed` is how many went, `kept` how many stayed. */
  clearedKept:
    "Cleared {removed, plural, one {# run} other {# runs}}, kept {kept, number} in progress",
  /** The toast's description listing the runs kept; `runs` is their ids, comma-separated. */
  clearKept: "Kept: {runs}",
  /** The clear history dialog's title; `runner` is its id. */
  clearTitle: "Clear the run history of {runner}?",
  /** The clear history dialog's description. */
  clearDescription:
    "Removes every finished run and its log, for every process. Runs still in progress are kept, record and log whole. The lifetime counters and the charts are untouched: Reset stats… is separate. This cannot be undone.",
  /** The clear history dialog's confirm button. */
  clearConfirm: "Clear history",
  /** The clear history dialog's confirm button while it works. */
  clearPending: "Clearing…",
  /** The note on runs whose process has gone. */
  clearStaleNote:
    "A run whose record still says running but whose process has gone (no lock names it, and it started over a day ago) counts as finished, and is removed.",
  /** The note on long parallel runs of a runner registered in another process. */
  clearParallelNote:
    "This runner is registered in another process and its runs may overlap, so the API cannot ask the process running them: a parallel run still going after a day is taken for crashed and removed too.",
  /** Why a kill was refused for a runner registered in another process. */
  notLocalKill:
    "Only the process executing a run can kill it, and this runner is registered only in another process. Use the management API of the process that runs it.",
  /** Why a reset of the stats was refused for a runner registered in another process. */
  notLocalResetStats:
    "Only the process that registered the runner can reset its stats, and this runner is registered only in another process. Use the management API of the process that runs it.",
  /** Why another write was refused for a runner registered in another process. */
  notLocalOther:
    "This action needs the runner registered in the API's process, and this runner is registered only in another process. Use the management API of the process that runs it.",
  /** Why a kill of one run was refused: the run is no longer active. */
  runNotFound:
    "That run is no longer active in this process: it finished, or was killed already. Refresh to see the runs in flight now.",
  /** Why a trigger was refused: the runner has stopped. */
  runnerStopped:
    "The runner has stopped (its process is shutting down, or it was stopped), so it cannot be triggered.",
  /** Why a trigger with arguments was refused. */
  argsNotAllowed:
    "This API does not accept run arguments (it was created without runnerTriggerArgs). Trigger without arguments.",
  /** Why a change of settings was refused: no owner can adopt it yet. */
  notConfigurable:
    "This runner cannot be configured from the API yet: no process running it has started since remote configuration shipped, so a setting would be stored and never adopted. Restart the runner on the current version, or change its settings where the runner is defined.",
  /** Why a setting was refused by the runner's own code. */
  configNotAllowed:
    "The runner's own code does not permit that setting — usually an execution mode outside its `allowedOverrides.executionModes`. Choose one of the modes offered, or widen the list where the runner is defined.",
  /** Why clearing the history failed: the runner is gone. */
  runnerNotFoundClear:
    "The runner no longer exists in this namespace (it was unregistered, or its state was removed), so it has no history left to clear.",
  /** Why a write failed: the runner is gone. */
  runnerNotFound:
    "The runner no longer exists in this namespace: it was unregistered, or its state was removed.",
});

/** The trigger dialog, and the toast of what a trigger did. */
export const RUNNER_TRIGGER_TEXT = defineMessages("jobs.runnerTrigger", {
  /** The dialog's title; `runner` is its id. */
  title: "Trigger {runner}?",
  /** The dialog's description. */
  description:
    "Asks for a run now. It starts at once, waits in the trigger queue, or is skipped, depending on the runner's state and options.",
  /** The dialog's confirm button. */
  confirm: "Trigger",
  /** The dialog's confirm button while it works. */
  pending: "Triggering…",
  /** The checkbox that skips the pause check. */
  force: "Run even while paused",
  /** The hint under that checkbox. */
  forceHint:
    "Force skips only the pause check. A busy runner, a lock held elsewhere, the concurrency cap and a full trigger queue still apply.",
  /** The arguments field's label. */
  args: "Arguments",
  /** The arguments field's hint. */
  argsHint:
    "Optional JSON handed to this run; leave empty for the runner's own args.",
  /** The arguments field's placeholder: an example in JSON. */
  argsPlaceholder: '\'{\' "date": "2026-11-18", "dryRun": true \'}\'',
  /** The note in the dialog of a runner registered in another process. */
  nonLocalNote:
    "This runner is registered in another process, so the run is queued for it: its owner starts it at its next sync.",
  /** The toast once a run started; `runner` is the runner's id. */
  started: "Run started on {runner}",
  /** The toast's description of a started run; `runId` is its id. */
  startedRun: "Run <code>{runId}</code>",
  /** The copy button's name, read by screen readers. */
  copyRunId: "Copy run id",
  /** The toast once a run is queued; `runner` is the runner's id. */
  queued: "Run queued on {runner}",
  /** The queued toast's description for a runner of this process; `position` is its place in the queue. */
  queuedLocal:
    "Position {position} in the trigger queue. It starts when the runner is free.",
  /** The queued toast's description for a runner of another process; `position` is its place in the queue. */
  queuedRemote:
    "Position {position} in the trigger queue. The process that owns the runner starts it at its next sync.",
  /** The toast when the trigger was skipped; `runner` is the runner's id. */
  skipped: "Run skipped on {runner}",
  /** Why a trigger was skipped: the runner is paused. */
  skipPaused:
    "The runner is paused. Tick “Run even while paused” to run it anyway, or resume it.",
  /** Why a trigger was skipped: a run is in progress. */
  skipBusy:
    "A run is already in progress, and this runner does not queue triggers.",
  /** Why a trigger was skipped: another process holds the lock. */
  skipLockHeld:
    "Another process holds the runner's lock (a run is in progress there), and this runner does not queue triggers.",
  /** Why a trigger was skipped: the concurrency limit is reached. */
  skipMaxConcurrency:
    "The runner is at its concurrency limit, and it does not queue triggers.",
  /** Why a trigger was skipped: the trigger queue is full. */
  skipQueueFull:
    "The runner's trigger queue is full (maxQueuedRuns). Try again once some queued runs have started.",
  /** Why a trigger was skipped: the runner has stopped. */
  skipStopped: "The runner has stopped, so nothing runs.",
  /** Why a scheduled time was skipped: another process took it. */
  skipFireClaimed:
    "Another process running this runner took this scheduled time, so it runs there rather than here. If no process took it, the claim could not be checked and the time was skipped to avoid running it twice.",
});

/** The schedule editor, and its checks. */
export const RUNNER_SCHEDULE_TEXT = defineMessages("jobs.runnerSchedule", {
  /** The schedule kind: a cron expression. */
  modeCron: "Cron",
  /** The schedule kind: an interval. */
  modeEvery: "Every",
  /** The schedule kind: one run at a time. */
  modeOnce: "Once",
  /** The schedule kind: none. */
  modeNone: "None",
  /** The interval's unit: seconds. */
  unitSeconds: "seconds",
  /** The interval's unit: minutes. */
  unitMinutes: "minutes",
  /** The interval's unit: hours. */
  unitHours: "hours",
  /** The toast once the schedule is removed; `runner` is the runner's id. */
  unscheduled: "{runner} is unscheduled",
  /** The toast once the schedule is saved; `runner` is the runner's id. */
  rescheduled: "Rescheduled {runner}",
  /** The toast's description when nothing is scheduled. */
  noNextRun: "No run is scheduled; it runs only when triggered.",
  /** The toast's description of the next run; `<time>` is where the relative time goes. */
  nextRun: "Next run <time></time>",
  /** The dialog's title; `runner` is the runner's id. */
  title: "Reschedule <code>{runner}</code>",
  /** The dialog's description. */
  description:
    "Replaces the stored schedule for every process running this runner.",
  /** The button that closes the dialog. */
  cancel: "Cancel",
  /** The save button while it works. */
  saving: "Saving…",
  /** The save button. */
  save: "Save schedule",
  /** The kinds' group name. */
  legend: "Schedule",
  /** The cron field's label. */
  cron: "Cron expression",
  /** The cron field's hint. */
  cronHint:
    "5 fields (minute hour day month weekday), 6 with seconds first, or a nickname such as @daily.",
  /** The cron field's placeholder: an example expression. */
  cronPlaceholder: "0 9 * * MON-FRI",
  /** The time zone field's label. */
  tz: "Time zone",
  /** The time zone field's hint. */
  tzHint:
    "Optional IANA name, e.g. Europe/London. Empty: the owner's local time (the zone of the process that runs it).",
  /** The time zone field's placeholder. */
  tzPlaceholder: "e.g. Europe/London",
  /** The interval field's label. */
  interval: "Interval",
  /** The interval field's placeholder. */
  intervalPlaceholder: "e.g. 15",
  /** The unit picker's label. */
  unit: "Unit",
  /** The anchor field's label. */
  anchor: "Anchor",
  /** The anchor field's hint. */
  anchorHint:
    "Optional: runs stay on this time's grid. Without one, each interval counts from when the schedule is applied.",
  /** The one-off time field's label. */
  runAt: "Run at",
  /** The one-off time field's hint when the time has passed. */
  runAtPast: "This time has passed: the runner will not fire.",
  /** The one-off time field's hint. */
  runAtHint: "One run at this time, then none.",
  /** The note when no schedule is chosen. */
  noneNote: "No schedule: the runner runs only when triggered.",
  /** The cron field's error when it is empty. */
  cronEmpty: "Enter a cron expression.",
  /** A field's error when it is too long; `max` is the most characters accepted. */
  tooLong: "At most {max} characters.",
  /** The cron field's error when it has the wrong number of fields; `count` is how many it has. */
  cronFields:
    "{count, plural, one {# field} other {# fields}}: expected 5, 6 with seconds first, or a nickname such as @daily.",
  /** The time zone field's error for an unknown zone; `tz` is what was typed. */
  tzUnknown:
    "“{tz}” is not a known time zone. Use an IANA name such as Europe/London or UTC.",
  /** The interval field's error. */
  intervalInvalid: "Enter an interval greater than zero.",
  /** The one-off time field's error when it is empty. */
  atMissing: "Pick a date and time.",
});

/** The settings editor, the summary's notes on overridden settings, and their checks and warnings. */
export const RUNNER_CONFIG_TEXT = defineMessages("jobs.runnerConfig", {
  /** The execution mode picker's choice: a child process per run. */
  modeChildProcess: "child-process — a child process per run",
  /** The execution mode picker's choice: a Worker thread per run. */
  modeWorkerThread: "worker-thread — a Worker thread per run",
  /** The execution mode picker's choice: in the runner's own process. */
  modeInProcess: "in-process — in the runner's own process",
  /** The execution mode picker's choice: on a remote executor, the only one a remote runner has. */
  modeRemote: "remote — on a remote executor, fixed by how the runner was made",
  /** The run mode picker's choice: runs may overlap. */
  runModeParallel: "parallel — runs may overlap",
  /** The run mode picker's choice: one run at a time. */
  runModeSingle: "single — one run at a time, cluster-wide",
  /** The schedule scope picker's choice: once across the processes. */
  scopeCluster: "cluster — each scheduled time runs once, in one process",
  /** The schedule scope picker's choice: in every process. */
  scopeProcess: "process — every process runs each scheduled time",
  /** A setting's name, and its field's label: the execution mode. */
  keyExecutionMode: "Execution mode",
  /** A setting's name, and its field's label: the run mode. */
  keyRunMode: "Run mode",
  /** A setting's name, and its field's label: the concurrency cap. */
  keyMaxConcurrency: "Max concurrency",
  /** A setting's name, and its field's label: the schedule scope. */
  keyScheduleScope: "Schedule scope",
  /** The summary's schedule scope: once across the processes. */
  scopeOnce: "Once across all processes",
  /** The summary's schedule scope: in every process. */
  scopeEvery: "In every process",
  /** A concurrency cap that is absent. */
  unlimited: "unlimited",
  /** The cap field's error for a fraction. */
  capWhole: "A whole number of runs, or empty for unlimited.",
  /** The cap field's error out of range; `min` and `max` are the bounds. */
  capRange: "Between {min} and {max, number}, or empty for unlimited.",
  /** The warning on a change of execution mode; `mode` is the new mode. */
  warnExecutionMode:
    "A run already in flight keeps the mode it started with, so {mode} applies from the next run.",
  /** The warning on a change from parallel to single. */
  warnToSingle:
    "Switching from parallel to single is not immediate across processes: a parallel run holds no lock, so overlap can persist for as long as the longest run in flight, plus however long an owner takes to adopt the change. Pause the runner first if exclusivity matters.",
  /** The warning on a lowered cap; `from` and `to` are the old and new caps. */
  warnLowerCap:
    "Lowering the cap from {from} to {to} only gates new runs: runs already in flight keep going.",
  /** The warning on a change to the process scope. */
  warnToProcess:
    "From the next scheduled time, every process running this runner starts its own run, so with several processes each scheduled time runs more than once.",
  /** The warning on a change to the cluster scope. */
  warnToCluster:
    "From the next scheduled time, one process runs each scheduled time and the others skip it. Processes on a version of @bunnery/jobs without this setting still run every scheduled time themselves.",
  /** The summary's settings override when nothing is overridden. */
  overriddenNone: "None: as the runner's code asks",
  /** Several refused settings' names; `first` lists all but the last, comma-separated, and `last` is the last. */
  refusedList: "{first} and {last}",
  /** The note on a setting the owner refused, when the code's value is unknown. */
  overrideRefused:
    "Override refused by the owner; it runs what its code asks for",
  /** The note on a setting the owner refused; `code` is what its code asks for. */
  overrideRefusedCode:
    "Override refused by the owner; it runs what its code asks for, {code}",
  /** The note on an overridden setting, when the code's value is unknown. */
  overridden: "Overridden here",
  /** The note on an overridden setting; `code` is what its code asks for. */
  overriddenCode: "Overridden here; its code asks for {code}",
  /** The summary's note when the owner refused the stored settings; `message` is its reason. */
  adoptionRefused: "The owner refused these settings: {message}",
  /** The summary's note when the owner refused some settings; `keys` names them, `message` is its reason. */
  adoptionRefusedKeys: "The owner refused {keys}: {message}",
  /** The summary's note on settings not adopted yet; `seq` is the stored version, `applied` the owner's. */
  adoptionPending:
    "Version {seq} has not been adopted yet (the owner is on {applied}); it takes effect at its next sync",
  /** The toast once the settings are saved; `runner` is the runner's id. */
  saved: "Saved the settings of {runner}",
  /** The toast once the settings are saved, before the owner adopts them; `runner` is the runner's id. */
  savedPending:
    "Saved the settings of {runner}; its owner adopts them at its next sync",
  /** The toast once every override is dropped; `runner` is the runner's id. */
  resetDone: "Reset {runner} to its code defaults",
  /** The dialog's title; `runner` is the runner's id. */
  title: "Settings of <code>{runner}</code>",
  /** The dialog's description. */
  description:
    "Where runs execute, whether they may overlap and where the schedule fires, for every process running this runner. A setting left to the runner's code follows the code.",
  /** The reset button while it works. */
  resetting: "Resetting…",
  /** The button that drops every override. */
  reset: "Reset to code defaults",
  /** The button that closes the dialog. */
  cancel: "Cancel",
  /** The save button while it works. */
  saving: "Saving…",
  /** The save button. */
  save: "Save settings",
  /** The note on settings not adopted yet; `seq` is the stored version, `applied` the owner's. */
  pending:
    "The stored settings (version {seq}) have not been adopted yet: the owner is on version {applied}. They take effect at its next sync.",
  /** The note when the owner refused some settings; `keys` names them, `<time>` is where the relative time goes, `message` is its reason. */
  refusedKeysAt: "The owner refused {keys} <time></time>: {message}",
  /** The note when the owner refused the stored settings; `<time>` is where the relative time goes, `message` is its reason. */
  refusedAllAt:
    "The owner refused the stored settings <time></time>: {message}",
  /** The execution mode field's hint. */
  executionModeHint: "Where each run executes. It applies from the next run.",
  /** The execution mode field's hint; `mode` is what the runner's code asks for. */
  executionModeHintCode:
    "Where each run executes. This runner's code asks for {mode}.",
  /**
   * The note on modes the code does not permit. `count` is how many are
   * missing, `missing` names them and `allowed` names those permitted, each comma-separated.
   */
  modesLimited:
    "{count, plural, one {{missing} is} other {{missing} are}} not offered: this runner's code permits only {allowed} (its <code>allowedOverrides.executionModes</code>). The API refuses any other with 409 <code>CONFIG_NOT_ALLOWED</code>.",
  /** The run mode field's hint. */
  runModeHint: "Whether runs may overlap.",
  /** The run mode field's hint; `mode` is what the runner's code asks for. */
  runModeHintCode:
    "Whether runs may overlap. This runner's code asks for {mode}.",
  /** The cap field's hint in single mode. */
  capHintSingle:
    "Only applies in parallel: single already allows one run at a time.",
  /** The cap field's hint; `min` and `max` are the bounds. */
  capHint:
    "Most concurrent runs, {min} to {max} from here. Empty means unlimited.",
  /** The cap field's hint; `min` and `max` are the bounds, `cap` what the runner's code asks for. */
  capHintCode:
    "Most concurrent runs, {min} to {max} from here. Empty means unlimited. This runner's code asks for {cap}.",
  /** The cap field's placeholder. */
  capPlaceholder: "Unlimited",
  /** The schedule scope field's hint. */
  scopeHint:
    "When several processes run this runner, whether each scheduled time runs once, in whichever process claims it first, or once in every process. Triggering it by hand is never affected.",
  /** The schedule scope field's hint; `scope` is what the runner's code asks for. */
  scopeHintCode:
    "When several processes run this runner, whether each scheduled time runs once, in whichever process claims it first, or once in every process. Triggering it by hand is never affected. This runner's code asks for {scope}.",
  /** What the source line calls the run mode and cap together. */
  concurrency: "Run mode and max concurrency",
  /** The source line of an overridden setting; `label` names it. */
  sourceOverridden: "{label}: overridden here.",
  /** The source line of a setting left to the code; `label` names it. */
  sourceCode: "{label}: as the runner's code asks.",
  /** The button that drops one override. */
  useCodeDefault: "Use the code default",
});
