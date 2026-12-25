/** A worker's actions and settings: the buttons, the Stop and Settings dialogs, their toasts and errors, and the worker page's Configuration card. */
import type { WorkerStopPersistence } from "../../../api/contract";
import { defineMessages } from "../../../../kit/i18n";

/** A worker's lifecycle actions: their buttons, toasts, errors and the Stop dialog. */
export const WORKER_ACTIONS_TEXT = defineMessages("jobs.workerActions", {
  /** The action group's name for screen readers; `id` is the worker's id. */
  group: "Actions for worker {id}",
  /** A button: stop taking jobs. */
  pause: "Pause",
  /** A button: take jobs again. */
  resume: "Resume",
  /** A button: start a stopped worker. */
  start: "Start",
  /** A button opening the Stop dialog. */
  stop: "Stop…",
  /** A button opening the Settings dialog. */
  settings: "Settings…",
  /** A toast; `id` is the worker's id. */
  paused: "Paused {id}",
  /** A toast while the worker has not yet acknowledged; `id` is the worker's id. */
  pauseAsked: "Asked {id} to pause; it stops taking jobs shortly",
  /** A toast; `id` is the worker's id. */
  resumed: "Resumed {id}",
  /** A toast while the worker has not yet acknowledged; `id` is the worker's id. */
  resumeAsked: "Asked {id} to resume; it takes jobs again shortly",
  /** A toast; `id` is the worker's id. */
  started: "Started {id}",
  /** A toast while the worker has not yet acknowledged; `id` is the worker's id. */
  startAsked: "Asked {id} to start; it takes jobs again shortly",
  /** A toast; `id` is the worker's id. */
  stopped: "Stopped {id}",
  /** A toast; `id` is the worker's id. */
  stoppedEveryReplica:
    "Stopped {id}; every replica of it stays stopped until started",
  /** A toast while the worker drains; `id` is the worker's id. */
  stopAsked: "Asked {id} to stop; it finishes its jobs first",
  /** A toast while the worker drains, the stop kept for its key; `id` is the worker's id. */
  stopAskedEveryReplica:
    "Asked {id} to stop; it finishes its jobs first; every replica of it stays stopped until started",
  /** An error toast's title; `id` is the worker's id. */
  pauseFailed: "Could not pause {id}",
  /** An error toast's title; `id` is the worker's id. */
  resumeFailed: "Could not resume {id}",
  /** An error toast's title; `id` is the worker's id. */
  startFailed: "Could not start {id}",
  /** Why no lifecycle action is offered: the record is lapsing. */
  blockedStale:
    "This worker stopped reporting, so nothing would receive the instruction. Its record lapses shortly.",
  /** Why no lifecycle action is offered: between states. */
  blockedTransitioning:
    "This worker is between states. Its actions come back once it settles.",
  /** Why no lifecycle action is offered, and an error's explanation: remote control is unavailable. */
  uncontrollable:
    "This API cannot control this worker: remote control is off for it, or it runs an older release that does not listen for instructions.",
  /** An error's explanation: the worker is not in the registry. */
  notFound:
    "This worker is not in the registry: it was never there, or its record was removed. Refresh to see the workers reporting now.",
  /** An error's explanation: the record lapsed. */
  gone: "This worker's record lapsed before the instruction reached it — its process stopped reporting. Refresh; if it comes back it will have a new id.",
  /** An error's explanation: the worker left the state the action needs; `action` is the action asked. */
  stateConflict:
    "Could not {action, select, pause {pause this worker} resume {resume this worker} stop {stop this worker} start {start this worker} other {change this worker's settings}}: it is no longer in the state that action needs. Refresh and look at its state — a stopped worker is started, not resumed.",
  /** An error's explanation: the stop's persistence cannot be chosen. */
  persistenceNotAllowed:
    "This deployment does not let a stop's persistence be chosen per request. Stop it with the behaviour the deployment configured.",
  /** An error's explanation: somebody else changed the worker. */
  contended:
    "Somebody else changed this worker while the dialog was open, so nothing was written. Refresh to see their change, then apply yours again.",
  /** An error's explanation: the settings were refused. */
  configNotAllowed:
    "The API refused these settings: a value is outside what it allows, or this deployment does not allow that setting to be overridden.",
  /** The Stop dialog's title; `id` is the worker's id. */
  stopTitle: "Stop worker {id}?",
  /** The Stop dialog's description for a worker running jobs; `count` is how many. */
  stopDescriptionActive:
    "It finishes the {count, plural, one {job it is running} other {# jobs it is running}} and takes no more. It stays listed, so you can start it again.",
  /** The Stop dialog's description for an idle worker. */
  stopDescriptionIdle:
    "It parks its loop and takes no jobs. It stays listed, so you can start it again.",
  /** The Stop dialog's confirm button. */
  stopConfirm: "Stop worker",
  /** The Stop dialog's confirm button while it works. */
  stopping: "Stopping…",
  /** The persistence choice's label. */
  persistence: "How long it stays stopped",
  /** A persistence choice: this incarnation only. */
  persistProcess: "Until this process restarts",
  /** A persistence choice: the worker's key. */
  persistKey: "Until somebody starts it again",
  /** What the process persistence does. */
  persistProcessHint:
    "A redeploy or a restart brings this worker back running, because the stop is recorded against this incarnation only.",
  /** What the key persistence does. */
  persistKeyHint:
    "Recorded against the worker's stable key, so every replica of it — including one started later — comes up stopped.",
});

/** Each stop persistence's choice and hint in {@link WORKER_ACTIONS_TEXT}. */
export const PERSISTENCE_KEYS = {
  process: { label: "persistProcess", hint: "persistProcessHint" },
  key: { label: "persistKey", hint: "persistKeyHint" },
} as const satisfies Record<
  WorkerStopPersistence,
  { label: string; hint: string }
>;

/** A worker key's settings: the Settings dialog and the worker page's Configuration card. */
export const WORKER_CONFIG_TEXT = defineMessages("jobs.workerConfig", {
  /** What `concurrency` is. */
  hintConcurrency: "How many jobs this worker runs at once.",
  /** What `pollInterval` is. */
  hintPollInterval: "How often it looks for work when nothing woke it, in ms.",
  /** What `maxBlock` is. */
  hintMaxBlock: "How long one wait for work may block, in ms.",
  /** What `lockDuration` is. */
  hintLockDuration:
    "How long a job's lock lasts before another worker may claim it, in ms.",
  /** What `heartbeatInterval` is. */
  hintHeartbeatInterval:
    "How often a held lock is renewed, in ms. Must be at most half the lock duration.",
  /** What `stalledInterval` is. */
  hintStalledInterval: "How often stalled jobs are looked for, in ms.",
  /** What `maxStalledCount` is. */
  hintMaxStalledCount: "How often one job may stall before it is failed.",
  /** What `reportInterval` is. */
  hintReportInterval:
    "How often this worker reports itself to the registry, in ms.",
  /** What `drainDelay` is. */
  hintDrainDelay:
    "How long it waits before declaring the queue drained, in ms.",
  /** What `endpointMaxInFlight` is (a worker on a remote executor). */
  hintEndpointMaxInFlight:
    "How many jobs may be in flight to the remote executor at once.",
  /** What `endpointBatch` is (a worker on a remote executor). */
  hintEndpointBatch:
    "How many jobs go to the remote executor in one call, up to what it accepts.",
  /** What `endpointTimeout` is (a worker on a remote executor). */
  hintEndpointTimeout:
    "How long one call to the remote executor may take, in ms.",
  /** A setting's value in milliseconds; `value` is the formatted number. */
  ms: "{value} ms",
  /** The dialog's title; `key` is the worker key. */
  dialogTitle: "Settings of {key}",
  /** The dialog's description; the tag wraps the worker key. */
  dialogDescription:
    "Stored against the worker’s key, so this reaches every worker carrying <code>{key}</code> — including ones started later — until you reset it. Changes apply in place: nothing drains or restarts.",
  /** A button closing the dialog. */
  cancel: "Cancel",
  /** A button dropping the override. */
  resetToCode: "Reset to code values",
  /** The reset button while it works. */
  resetting: "Resetting…",
  /** A button saving the settings. */
  save: "Save settings",
  /** The save button while it works. */
  saving: "Saving…",
  /** A toast; `key` is the worker key. */
  saved: "Saved the settings of {key}",
  /** A toast when several workers carry the key; `key` is the worker key, `count` how many workers. */
  savedMany: "Saved the settings of {key}; {count} workers carry it",
  /** A toast; `key` is the worker key. */
  reset: "Reset {key} to the values in its code",
  /** When a change waits to be taken up. */
  pending:
    "A change is waiting to be taken up, so the values below are the ones this worker still runs with. Saving now replaces the waiting change.",
  /** When the worker reports no settings. */
  notReported:
    "This worker does not report its settings, so there is nothing to show yet. It reports them at its next heartbeat.",
  /** A setting's allowed range; `min` and `max` are its bounds. */
  bounds: "{min}–{max}.",
  /** An overridden setting's note; `code` is the value its code asks for. */
  overriddenCode: "Overridden; its code asks for {code}.",
  /** A setting's note; `code` is the value its code asks for. */
  codeAsks: "Its code asks for {code}.",
  /** An overridden setting's note when its code leaves it to the remote executor's own limit. */
  overriddenExecutorLimit:
    "Overridden; its code leaves it to the executor's own limit.",
  /** A setting's note when its code leaves it to the remote executor's own limit. */
  codeExecutorLimit: "Its code leaves it to the executor's own limit.",
  /** A setting's value when the code leaves it to the remote executor, before the executor first answers. */
  executorLimit: "The executor's limit",
  /** A setting box's placeholder: an example value. */
  example: "e.g. 4",
  /** A button putting the code's value in the box. */
  useCode: "Use code value",
  /** The Configuration card's title. */
  cardTitle: "Configuration",
  /** The change-pending badge's tooltip. */
  changePendingHint:
    "A change was recorded and an instance has not taken it up yet. It applies within seconds.",
  /** The badge of a key with a change to take up. */
  changePending: "Change pending",
  /** A button opening the Settings dialog. */
  edit: "Edit settings…",
  /** When no instance reports its settings. */
  noneReported:
    "No instance of this key reports its settings (it predates remote configuration, or the backend keeps no config), so there is nothing to show.",
  /** When no override is stored. */
  noOverride: "No override is stored: every value is what the code asks for.",
  /** The override's summary; `seq` is its version, `count` the settings it replaces, `total` all settings, and the `written` tag holds when it was written, the `time` tag its time. */
  overrideWritten:
    "An override (version {seq}<written>, written <time></time></written>) replaces {count} of the {total} settings, for every instance of this key.",
  /** The override's summary with no time; `seq` is its version, `count` the settings it replaces, `total` all settings. */
  override:
    "An override (version {seq}) replaces {count} of the {total} settings, for every instance of this key.",
  /** When instances differ; the tag wraps `id`, the instance whose values are shown. */
  differs:
    "Not every instance runs with these values (they are <code>{id}</code>’s): a change is still being taken up, or the instances’ code differs. Each instance’s Settings… shows its own.",
  /** The settings table's name for screen readers; `key` is the worker key. */
  table: "Settings of {key}",
  /** A column header. */
  setting: "Setting",
  /** A column header: the value in force. */
  runningWith: "Running with",
  /** A column header: the value the code asks for. */
  codeAsksFor: "Code asks for",
  /** A column header: where the value comes from. */
  source: "Source",
  /** The derived note's tooltip on heartbeatInterval. */
  derivedHint: "Derived rather than given: a third of lockDuration.",
  /** The derived note's tooltip on endpointMaxInFlight. */
  derivedEndpointMaxInFlight:
    "Derived rather than given: the worker's concurrency.",
  /** The derived note's tooltip on endpointTimeout. */
  derivedEndpointTimeout:
    "Derived rather than given: the remote executor's own limit on one call.",
  /** After a derived value. */
  derived: "(derived)",
  /** The overridden badge's tooltip. */
  overriddenHint: "Replaced by the override stored for this key.",
  /** The badge of an overridden setting. */
  overridden: "Overridden",
  /** The source of a value the code gave. */
  code: "Code",
  /** When no instance is live. */
  offline:
    "No instance of this key is live, so its configuration cannot be shown until one reports: the values a worker runs with and the ones its code asks for come from the running worker.",
  /** When no override is stored for a key with no live instance. */
  noneStored: "No override is stored for this key.",
  /** The stored override; `seq` is its version, and the `time` tag is when it was written. */
  stored:
    "An override is stored for this key (version {seq}, written <time></time>). The next instance to start takes it up.",
  /** A button opening the reset confirmation. */
  resetOpen: "Reset to code values…",
  /** The reset confirmation's title; `key` is the worker key. */
  resetTitle: "Reset {key}?",
  /** The reset confirmation's description. */
  resetDescription:
    "Drops the override stored for this key, so every instance started from now on runs with what its code asks for.",
  /** The reset confirmation's button. */
  resetConfirm: "Reset",
});
