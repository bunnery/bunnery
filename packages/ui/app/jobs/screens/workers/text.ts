/** The workers screens' text: the list, the worker page, its cards, the worker table and the sentences its helpers build. */
import type { WorkerState, WorkerTargetKind } from "../../api/contract";
import type {
  WorkerSummonProvenanceDto,
  WorkerTargetInfoDto,
} from "../../api/types";
import { defineMessages } from "../../../kit/i18n";

/** The Workers list screen's messages (`/workers`). */
export const WORKERS_TEXT = defineMessages("jobs.workers", {
  /** The page's heading. */
  title: "Workers",
  /** The empty state's title when the caller may not list workers. */
  deniedTitle: "Nothing to show",
  /** The empty state's description when the caller may not list workers. */
  deniedDescription: "You may not list workers on this API.",
  /** A server's heading when the API hides every worker's host and pid. */
  hostsHidden: "Hosts hidden by the API",
  /** A server's heading; `host` is its host name, `pid` its process id. */
  serverTitle: "{host} · pid {pid}",
  /** Stands in for a host the server does not name, in a server's heading. */
  unknownHost: "unknown host",
  /** A worker count, beside a server's heading or a service's card title. */
  workerCount: "{count, plural, one {# worker} other {# workers}}",
  /** A server's workers table's name for screen readers; `server` is the server's heading. */
  serverTable: "Workers on {server}",
  /** A service card's title for processes that name no service. */
  noService: "No service named",
  /** Under the no-service card's title; the tag wraps the option's name. */
  noServiceNote:
    "These processes set no <code>service</code> on their BunJobs context, so they are grouped by host and pid alone.",
  /** The empty first option a filter select offers before it is set. */
  chooseValue: "Choose a value",
  /** The filter toolbar's name, and the search box's placeholder. */
  filter: "Filter workers",
  /** The search box's label, read by screen readers. */
  searchLabel: "Filter workers by id, queue or host",
  /** The queue filter's label. */
  queue: "Queue",
  /** The queue filter's "no filter" choice. */
  anyQueue: "Any queue",
  /** The service filter's label. */
  service: "Service",
  /** The service filter's "no filter" choice. */
  anyService: "Any service",
  /** The host filter's label. */
  host: "Host",
  /** The host filter's "no filter" choice. */
  anyHost: "Any host",
  /** The state filter's label. */
  state: "State",
  /** The state filter's "no filter" choice. */
  anyState: "Any state",
  /** The health filter's label: a remote worker's executor health. */
  health: "Health",
  /** The health filter's "no filter" choice. */
  anyHealth: "Any health",
  /** The button that clears every filter. */
  clearFilters: "Clear filters",
  /** When a link carries a host filter the API cannot apply; `host` is the filter's value, inside the code tag. */
  hostIgnored:
    "This API hides worker hosts, so the host filter in this link (<code>{host}</code>) is ignored.",
  /** The spinner's label while the workers load. */
  loading: "Loading workers",
  /** The error view's title when the workers could not be read. */
  loadError: "Could not load workers",
  /** The empty state's title when no worker reports. */
  noneTitle: "No live workers",
  /** The empty state's description when no worker reports. */
  noneDescription:
    "Workers appear here once a process runs one and it reports.",
  /** The empty state's title when the filters match no worker. */
  noMatchTitle: "No workers match these filters",
  /** The empty state's description when the filters match no worker. */
  noMatchDescription: "No live worker has every value chosen above.",
  /** The empty state's description when the filters, a health among them, match no worker. */
  noMatchHealthDescription:
    "No live worker has every value chosen above. Health applies to remote workers only: a worker that runs its jobs itself has none.",
  /** The empty state's title when the search box matches no worker. */
  noSearchTitle: "No workers match",
  /** The empty state's description when the search box matches no worker; `search` is what was typed. */
  noSearchDescription: "No worker id, queue or host contains “{search}”.",
  /** How many workers are shown, on how many servers; `workers` and `servers` are counts. */
  count:
    "{workers, plural, one {# worker} other {# workers}} on {servers, plural, one {# server} other {# servers}}",
  /** After the count, when the search box hides some; `total` is every live worker. */
  countOf: "(of {total})",
});

/** The worker table's messages, wherever it is listed. */
export const WORKER_TABLE_TEXT = defineMessages("jobs.workerTable", {
  /** A worker state's name: taking jobs. */
  stateRunning: "Running",
  /** A worker state's name: taking no new jobs. */
  statePaused: "Paused",
  /** A worker state's name: finishing its jobs before it parks. */
  stateStopping: "Stopping",
  /** A worker state's name: parked. */
  stateStopped: "Stopped",
  /** A worker state's name: taking up changed settings. */
  stateRestarting: "Restarting",
  /** The running state's badge tooltip. */
  hintRunning: "Taking jobs from its queue.",
  /** The paused state's badge tooltip. */
  hintPaused: "Its loop runs, but it takes no new jobs until it is resumed.",
  /** The stopping state's badge tooltip. */
  hintStopping: "Finishing the jobs it holds; it takes no more.",
  /** The stopped state's badge tooltip. */
  hintStopped: "Parked, and still listed, so it can be started again.",
  /** The restarting state's badge tooltip. */
  hintRestarting: "Taking up changed settings; this lasts milliseconds.",
  /** The badge of a worker that has a change to take up. */
  changePending: "Change pending",
  /** The change-pending badge's tooltip. */
  changePendingHint:
    "A change was recorded and this worker has not taken it up yet. It applies within seconds.",
  /** The badge of a worker whose record is lapsing. */
  notReporting: "Not reporting",
  /** The not-reporting badge's tooltip. */
  notReportingHint:
    "This worker stopped reporting. Its record lapses unless it reports again.",
  /** Read by screen readers before the target badge's label. */
  runsIn: "Runs in:",
  /** Read by screen readers before a remote worker's health badge. */
  executor: "Executor:",
  /** The tooltip of a counter cell's dash, for a worker that reports no counts. */
  countsNotReported:
    "This worker does not report its counts (it predates them).",
  /** The tooltip of a memory cell's dash, for a worker that reports no memory. */
  memoryNotReported:
    "This worker does not report its process memory (it predates it).",
  /** The Memory column header's tooltip. */
  memoryHint:
    "Resident memory of the process this worker runs in, at its last report — not the worker's own. Workers sharing a pid repeat the same figure, so do not add these up; to size a host, take one row per pid.",
  /** The Heartbeat cell's tooltip; `rtt` is the round trip in milliseconds, formatted. */
  heartbeatHint:
    "Last write took {rtt} ms (the previous report's round trip to the driver, not a network ping).",
  /** A column header. */
  worker: "Worker",
  /** A column header. */
  queue: "Queue",
  /** A column header. */
  host: "Host",
  /** A column header: the process id. */
  pid: "Pid",
  /** A column header. */
  state: "State",
  /** A column header: jobs running now against how many it may run. */
  activeConcurrency: "Active / concurrency",
  /** A column header. */
  completed: "Completed",
  /** The Completed column header's tooltip. */
  completedHint:
    "Jobs this incarnation completed since it started; a restart starts it again.",
  /** A column header. */
  failed: "Failed",
  /** The Failed column header's tooltip. */
  failedHint:
    "Attempts this incarnation failed since it started; a restart starts it again.",
  /** A column header. */
  memory: "Memory",
  /** A column header. */
  started: "Started",
  /** A column header. */
  heartbeat: "Heartbeat",
  /** A column header. */
  actions: "Actions",
  /** The tooltip of a worker key's link to its page; `key` is the stable key. */
  keyLink: "Every instance of {key}, its settings and its numbers",
  /** The pager's name for screen readers; `label` is the table's name. */
  pages: "Pages of {label}",
});

/** Each worker state's name in {@link WORKER_TABLE_TEXT}. */
export const WORKER_STATE_LABEL_KEYS = {
  running: "stateRunning",
  paused: "statePaused",
  stopping: "stateStopping",
  stopped: "stateStopped",
  restarting: "stateRestarting",
} as const satisfies Record<WorkerState, string>;

/** The worker page's messages (`/workers/:queue/:key`). */
export const WORKER_TEXT = defineMessages("jobs.worker", {
  /** The breadcrumb back to the Workers list. */
  crumb: "Workers",
  /** Read by screen readers before the key in the page's heading. */
  titlePrefix: "Worker",
  /** The empty state's title when the caller may not list workers. */
  hiddenTitle: "Instances hidden",
  /** The empty state's description when the caller may not list workers. */
  hiddenDescription:
    "You may not list workers on this queue, so its instances and configuration are not shown.",
  /** A fact's label: the queue the key's workers consume. */
  queue: "Queue",
  /** A fact's label: the service the instances run in. */
  service: "Service",
  /** The service fact when the instances name none. */
  noneNamed: "None named",
  /** The service fact's hint while no instance is live. */
  serviceUnknown: "Known once an instance reports.",
  /** The spinner's label while the worker loads. */
  loading: "Loading this worker",
  /** The error view's title when the worker could not be read. */
  loadError: "Could not load this worker",
  /** The Instances card's title. */
  instances: "Instances",
  /** The Instances card's count. */
  liveCount: "{count, plural, one {# live instance} other {# live instances}}",
  /** The empty state's title when no instance is live. */
  noInstanceTitle: "No live instance",
  /** The empty state's description when no instance is live. */
  noInstanceDescription:
    "No worker carrying this key is reporting now. One appears here when a process starts it; a stopped worker that lapsed is not listed.",
  /** The instances table's name for screen readers; `key` is the stable key. */
  instancesTable: "Instances of {key}",
});

/** The worker page's analytics and jobs cards' messages. */
export const WORKER_CARDS_TEXT = defineMessages("jobs.workerCards", {
  /** The analytics card's title. */
  analyticsTitle: "Throughput and busyness",
  /** The analytics range picker's name. */
  analyticsRange: "Range for this worker's numbers",
  /** The spinner's label while the numbers load. */
  analyticsLoading: "Loading this worker's numbers",
  /** The error's title when the numbers could not be read. */
  analyticsError: "Could not load this worker's numbers",
  /** The throughput section's heading and name. */
  throughput: "Throughput",
  /** The throughput totals' name for screen readers. */
  throughputTotals: "Throughput totals",
  /** A throughput total's label. */
  completed: "Completed",
  /** A throughput total's label. */
  failed: "Failed",
  /** Under the Failed total. */
  failedHint: "Attempts that failed.",
  /** The throughput chart's name; `key` is the worker key, `completed` and `failed` formatted counts, `axis` the range's description. */
  throughputChart: "{key}: {completed} completed, {failed} failed, {axis}",
  /** The busyness section's heading and name. */
  busyness: "Busyness",
  /** When no heartbeat was sampled in the range. */
  noSamples:
    "No heartbeat landed in this range, so nothing was sampled — the worker was not reporting, which is not the same as idle.",
  /** The busyness totals' name for screen readers. */
  busynessTotals: "Busyness totals",
  /** A busyness total's label. */
  meanInFlight: "Mean in flight",
  /** The mean-in-flight value; `mean` and `concurrency` are formatted numbers. */
  meanValue: "{mean} / {concurrency}",
  /** Under the mean-in-flight value. */
  meanHint: "Against the concurrency of the last sample.",
  /** A busyness total's label. */
  mostInFlight: "Most in flight",
  /** A busyness total's label. */
  samples: "Samples",
  /** Under the samples value. */
  samplesHint: "Heartbeats in the range.",
  /** The busyness chart's name; `key` is the worker key, `axis` the range's description. */
  busynessChart: "{key}: mean jobs in flight against its concurrency, {axis}",
  /** When the backend records no busyness. */
  noBusyness: "This backend records no busyness for workers.",
  /** The jobs card's title: honest about what attribution records, the last attempt only. */
  jobsTitle: "Jobs whose last attempt this key ran",
  /** The state tab that lists every state. */
  jobsAll: "All",
  /** The empty state's title when the backend records no attribution. */
  jobsUnrecordedTitle: "Not recorded by this backend",
  /** The empty state's description when the backend records no attribution. */
  jobsUnrecordedDescription:
    "This backend does not record which worker ran a job, so a worker's jobs cannot be listed.",
  /** The empty state's title when the caller may not list jobs. */
  jobsHiddenTitle: "Jobs hidden",
  /** The empty state's description when the caller may not list jobs. */
  jobsHiddenDescription: "You may not list this queue's jobs.",
  /** The empty state's title when the key holds a comma. */
  jobsUnfilterableTitle: "Cannot be filtered to this key",
  /** The empty state's description when the key holds a comma. */
  jobsUnfilterableDescription:
    "The API splits every filter value at commas, and this key contains one, so the job list cannot be filtered to it.",
  /** The jobs section's name for screen readers. */
  jobsSection: "Jobs this key ran",
  /** Above the state tabs: what attribution records. */
  jobsLastAttempt:
    "Only a job's last attempt is recorded: a job that failed on another worker and then ran here is listed on this page alone.",
  /** The state tabs' name for screen readers. */
  jobsStates: "Job states",
  /** The finished-range picker's name. */
  jobsRange: "Range these jobs finished in",
  /** Under the range picker on the All tab; `range` describes the range. */
  jobsFinishedAll:
    "Finished in: {range}. Only a completed or dead job has a finish time, so a range lists those alone; choose Active for the jobs this key is running now.",
  /** Under the range picker on a state's tab; `range` describes the range. */
  jobsFinished: "Finished in: {range}.",
  /** On a tab whose jobs have not finished, with no state to name. */
  jobsNoRangeThese:
    "These jobs have not finished, so no date range applies to them: this lists every one whose last attempt this key ran, whenever that was.",
  /** On a tab whose jobs have not finished; `state` is the state's name. */
  jobsNoRange:
    "{state} jobs have not finished, so no date range applies to them: this lists every one whose last attempt this key ran, whenever that was.",
  /** The spinner's label while the jobs load. */
  jobsLoading: "Loading this key's jobs",
  /** The error view's title when the jobs could not be read. */
  jobsError: "Could not load this key's jobs",
  /** The jobs table's name for screen readers; `key` is the worker key. */
  jobsTable: "Jobs whose last attempt {key} ran",
  /** The empty state's title when no job matches. */
  jobsEmptyTitle: "No jobs",
  /** The empty state's description when no job matches. */
  jobsEmptyDescription:
    "No job whose last attempt this key ran matches the state, range and filters. Which worker ran a job is kept only as long as the job itself: jobs removed on completion are not listed.",
  /** The pager's name for screen readers. */
  jobsPages: "Pages of this key's jobs",
});

/** How a worker's summon reads: its badges, tooltips and the Summoned card. */
export const WORKER_SUMMON_TEXT = defineMessages("jobs.workerSummon", {
  /** A requested mode's name: exit once the queue is idle. */
  modeExitOnIdle: "Exit when idle",
  /** What the exit-when-idle mode asks. */
  hintExitOnIdle:
    "The summoner asked it to exit once its queue has no work for it.",
  /** A requested mode's name: keep running. */
  modeUntilStopped: "Run until stopped",
  /** What the run-until-stopped mode asks. */
  hintUntilStopped:
    "The summoner asked it to keep running until something stops it.",
  /** A requested mode's name: inside one platform invocation. */
  modeInInvocation: "Within one invocation",
  /** What the within-one-invocation mode asks. */
  hintInInvocation:
    "The summoner asked it to run inside a single platform invocation, and end with it.",
  /** Said of every summon: it is how the worker was started, not a setting. */
  note: "How this worker was started, as its summoner recorded it. The mode and deadline are what the summoner requested, not a report of what the worker is doing.",
  /** A mode this version does not know; `mode` is the raw value. */
  unknownMode:
    'The summoner requested a mode this version of the UI does not know ("{mode}").',
  /** The summon badge when the summoner names no kind. */
  badge: "Summoned",
  /** The summon badge; `kind` is the summoner's kind. */
  badgeBy: "Summoned by {kind}",
  /** The unit badge; `group` is the summon group's name. */
  unit: "Unit of {group}",
  /** The unit badge's tooltip; `group` is the summon group's name. */
  unitHint:
    "This worker runs in the shared unit summoned for the summon group {group}: one process serving its member queues.",
  /** The summon badge's tooltip begins; `id` is the summon attempt's id. */
  startedBy: "Started by a summoner, attempt {id}.",
  /** The summon tooltip's mode it actually runs in; `mode` is a mode's name. */
  runsAs: "Runs as: {mode}.",
  /** The summon tooltip's requests, both given; `mode` is a mode's name, `deadline` an instant. */
  requestedBoth:
    "The summoner's requested mode: {mode}; requested deadline: {deadline}.",
  /** The summon tooltip's requested mode alone; `mode` is a mode's name. */
  requestedMode: "The summoner's requested mode: {mode}.",
  /** The summon tooltip's requested deadline alone; `deadline` is an instant. */
  requestedDeadline: "The summoner's requested deadline: {deadline}.",
  /** The summon tooltip's end. */
  notSetting: "How it was started, not a setting.",
  /** The Summoned card's title. */
  cardTitle: "Summoned",
  /** The card's table's name for screen readers; `key` is the worker key. */
  table: "Summoned instances of {key}",
  /** A column header: the instance's id. */
  instance: "Instance",
  /** A column header: the summon attempt's id. */
  summon: "Summon",
  /** A column header: the summoner's kind. */
  summoner: "Summoner",
  /** A column header: the summon group whose unit it runs in. */
  unitOf: "Unit of",
  /** A column header: the mode it actually runs in. */
  runsAsHeader: "Runs as",
  /** A column header. */
  requestedModeHeader: "Requested mode",
  /** A column header. */
  requestedDeadlineHeader: "Requested deadline",
  /** A column header: the platform's handle. */
  handle: "Handle",
  /** The Runs-as cell's tooltip. */
  runsAsHint:
    "The mode it actually runs in: its own option, else the requested mode, else exit when idle.",
  /** The requested deadline's tooltip. */
  deadlineHint: "As requested by the summoner.",
  /** Under the table; `count` is the instances that report no summon. */
  others:
    "{count, plural, one {# other instance of this key reports} other {# other instances of this key report}} no summon.",
});

/** Each requested mode's name and meaning in {@link WORKER_SUMMON_TEXT}. */
export const SUMMON_MODE_KEYS = {
  "exit-on-idle": { label: "modeExitOnIdle", hint: "hintExitOnIdle" },
  "until-stopped": { label: "modeUntilStopped", hint: "hintUntilStopped" },
  "in-invocation": { label: "modeInInvocation", hint: "hintInInvocation" },
} as const satisfies Record<
  NonNullable<WorkerSummonProvenanceDto["mode"]>,
  { label: string; hint: string }
>;

/** How a worker's target reads: its badge, tooltip and the Target card. */
export const WORKER_TARGET_TEXT = defineMessages("jobs.workerTarget", {
  /** A target kind's name. */
  kindInProcess: "In process",
  /** What the in-process kind means. */
  hintInProcess:
    "Its attempts run in the worker's own process, on the thread that claims them.",
  /** A target kind's name. */
  kindWorkerThread: "Worker thread",
  /** What the worker-thread kind means. */
  hintWorkerThread:
    "Each attempt runs on a fresh worker thread (a Web Worker) inside the worker's process.",
  /** A target kind's name. */
  kindChildProcess: "Child process",
  /** What the child-process kind means. */
  hintChildProcess:
    "Each attempt runs in a fresh child process, which can be killed if it ignores its signal.",
  /** A target kind's name. */
  kindContainer: "Container",
  /** What the container kind means. */
  hintContainer:
    "Each attempt runs in a fresh container: no network, none of the worker's environment, a read-only filesystem.",
  /** A target kind's name: a remote executor reached over signed HTTP. */
  kindEndpoint: "Remote executor",
  /** What the remote-executor kind means. */
  hintEndpoint:
    "Its attempts run on a remote executor's handlers, one signed request per attempt; the worker keeps the claim and records the outcome.",
  /** A target kind's name: one the application supplied. */
  kindCustom: "Custom",
  /** What the custom kind means. */
  hintCustom: "Its attempts run on a target the application supplied.",
  /** A processor form's name: a function. */
  processorFunction: "Function",
  /** A processor form's name: a processor file. */
  processorFile: "File",
  /** A processor form's name: a remote executor's handlers. */
  processorRemote: "Remote handlers",
  /** Said of every target: it comes from the code, so no dialog changes it. */
  fixedNote:
    "Set in the worker's code when it was built; changing it is a redeploy, not a setting.",
  /** A kind this version does not know; `kind` is the raw value. */
  unknownKind:
    'Its attempts run on a target this version of the UI does not know ("{kind}").',
  /** In the target tooltip, a custom target's name; `name` is the name. */
  named: 'Named "{name}" by the application.',
  /** The Target card's title. */
  cardTitle: "Target",
  /** While no instance has reported. */
  unknownYet:
    "Where this key's attempts run is known once an instance reports.",
  /** For instances too old to report a target. */
  predates:
    "This worker predates target reporting, so it does not say where its attempts run.",
  /** The tooltip of a dash for a worker that reports no target. */
  notReported: "Not reported: this worker predates target reporting.",
  /** A fact's label and a column header: where attempts run. */
  runsIn: "Runs in",
  /** A fact's label and a column header. */
  processor: "Processor",
  /** A fact's label and a column header: a custom target's name. */
  name: "Name",
  /** A fact's label and a column header: the processor file. */
  file: "File",
  /** A fact's label and a column header: a container target's image. */
  image: "Image",
  /** A fact's label: the container runtime a container target asks for. */
  runtime: "Runtime",
  /** A fact's label: the network a container target's containers join. */
  network: "Network",
  /** The network fact when the containers join none. */
  networkNone: "None",
  /** What no network means. */
  networkNoneHint:
    "No route anywhere: not the internet, the host or another container.",
  /** What a named network means. */
  networkNamedHint:
    "A network the operator made. Every container on it reaches what it reaches, and each other.",
  /** A fact's label: how a container target uses its containers. */
  containers: "Containers",
  /** A container target that starts a fresh container per attempt. */
  reuseNeverLabel: "A fresh one per attempt",
  /** What a fresh container per attempt means. */
  reuseNeverHint:
    "No container runs a second attempt. Spares are started ahead, so an attempt need not wait for the engine.",
  /** A container target whose containers run attempt after attempt. */
  reuseWorkerLabel: "Reused across attempts",
  /** What reused containers mean. */
  reuseWorkerHint:
    "Each container runs attempt after attempt, each on a fresh thread. Meant for trusted code only: files and processes carry from one job to the next.",
  /** A fact's label: how many spare containers the pool keeps started. */
  sparesKept: "Spares kept",
  /** A fact's label: the pool's containers as they are now. */
  now: "Now",
  /** The pool's counts; `busy` run an attempt, `idle` wait for one. */
  poolCounts: "{busy, number} running, {idle, number} waiting",
  /** The pool's counts while some start; `starting` are still starting. */
  poolCountsStarting:
    "{busy, number} running, {idle, number} waiting, {starting, number} starting",
  /** After the pool's counts; `started` is how many containers it has started. */
  poolStarted: "({started, number} started so far)",
  /** After the pool's counts, added over several instances; `started` is how many containers they started, `instances` how many instances report a pool. */
  poolStartedAcross:
    "({started, number} started so far, across {instances, number} instances)",
  /** While a remote worker's executor has not answered it. */
  remotePending:
    "The executor has not answered this worker yet: its health is known once it does.",
  /** A fact's label: where the remote executor is. */
  endpoint: "Endpoint",
  /** A fact's label: how the worker reaches its executor. */
  binding: "Binding",
  /** A fact's label: the name the remote executor declares. */
  executorName: "Executor",
  /** What the executor runs, when it runs any name it is sent. */
  namesAny: "Any",
  /** A fact's label: when the executor last answered. */
  lastAnswer: "Last answer",
  /** A fact's label and a column header: the executor's health. */
  health: "Health",
  /** A fact's label and a column header: the executor's last canary. */
  lastCanary: "Last canary",
  /** A fact's label: how much work the executor takes. */
  capacity: "Capacity",
  /** A fact's label and a column header: the sessions to the executor. */
  sessions: "Sessions",
  /** A canary that passed; `ms` is how long it took. Followed by when it ran. */
  canaryPassed: "Passed in {ms, number} ms,",
  /** A canary that failed; `ms` is how long it took. Followed by when it ran. */
  canaryFailed: "Failed in {ms, number} ms,",
  /** An instance whose executor has run no canary yet. */
  canaryNone: "None yet",
  /** The executor's capacity; `inFlight` attempts run of `max`. */
  capacityCounts: "{inFlight, number} of {max, number} in flight",
  /** The executor's capacity when it takes no new work. */
  capacityCountsFull:
    "{inFlight, number} of {max, number} in flight, taking no new work",
  /** The sessions a worker holds to its executor. */
  sessionsCounts:
    "{open, number} open, {resumed, number} resumed, {lost, number} lost",
  /** The per-instance health table's name for screen readers; `key` is the worker key. */
  remoteTable: "Remote executor health of {key}",
  /** A column header: the instance. */
  instance: "Instance",
  /** The tooltip of an instance whose executor has not answered. */
  remoteInstancePending: "The executor has not answered this instance yet.",
  /** A remote executor's health: it passes its canaries. */
  healthHealthy: "Healthy",
  /** What healthy means. */
  healthHealthyHint:
    "The executor passed its last canary and reports as each attempt runs.",
  /** A remote executor's health: it works, with a limit. */
  healthDegraded: "Degraded",
  /** What degraded means. */
  healthDegradedHint:
    "The executor takes work, with a limit worth knowing: the reason says which.",
  /** A remote executor's health: the worker sends it nothing. */
  healthUnhealthy: "Unhealthy",
  /** What unhealthy means. */
  healthUnhealthyHint:
    "The worker sends the executor no work until it answers again.",
  /** A remote executor's health: not judged yet. */
  healthUnknown: "Unknown",
  /** What unknown means. */
  healthUnknownHint:
    "The worker has not heard enough from the executor yet to judge it.",
  /** A health state this version does not know; `state` is the raw value. */
  healthUnknownState:
    'A state this version of the UI does not know ("{state}").',
  /** Why a remote executor is not healthy: a proxy buffers its stream. */
  reasonBuffering:
    "Something on the way holds its streamed answers back until the end, so progress arrives late.",
  /** Why a remote executor is not healthy: its binding reports only at the end. */
  reasonNoInAttemptReporting:
    "Its binding answers once, at the end, so a lost attempt shows only at its deadline.",
  /** Why a remote executor is not healthy: its canary failed. */
  reasonCanaryFailed:
    "Its last canary failed: it takes no work until one passes.",
  /** Why a remote executor is not healthy: its canary was slow. */
  reasonCanarySlow: "Its last canary passed, slowly.",
  /** Why a remote executor is not healthy: it says it has no room. */
  reasonNoCapacity: "It says it is not ready for new work.",
  /** Why a remote executor is not healthy: the worker's breaker is open. */
  reasonBreakerOpen:
    "Its attempts failed too often in a row, so the worker stopped sending them for a while.",
  /** Why a remote executor is not healthy: no canary checks its handlers. */
  reasonNotFunctionallyProbed:
    "It answers, but no canary runs, so nothing has checked that its handlers work.",
  /** A column header. */
  instances: "Instances",
  /** When the instances report different targets. */
  differs:
    "Not every instance of this key runs the same way: a redeploy is still rolling out, or the instances were built from different code. Each row is one way, with the instances that report it.",
  /** The mixed-targets table's name for screen readers; `key` is the worker key. */
  table: "Targets of {key}",
  /** Before a row's instance ids; `count` is how many instances. */
  instanceCount: "{count, plural, one {# instance} other {# instances}}:",
  /** After the first instance ids; `count` is how many more are not named. */
  more: "and {count, plural, other {# more}}",
});

/** Each known target kind's name and meaning in {@link WORKER_TARGET_TEXT}. */
export const TARGET_KIND_KEYS = {
  "in-process": { label: "kindInProcess", hint: "hintInProcess" },
  "worker-thread": { label: "kindWorkerThread", hint: "hintWorkerThread" },
  "child-process": { label: "kindChildProcess", hint: "hintChildProcess" },
  container: { label: "kindContainer", hint: "hintContainer" },
  endpoint: { label: "kindEndpoint", hint: "hintEndpoint" },
  custom: { label: "kindCustom", hint: "hintCustom" },
} as const satisfies Record<WorkerTargetKind, { label: string; hint: string }>;

/** Each known processor form's name in {@link WORKER_TARGET_TEXT}. */
export const PROCESSOR_KEYS = {
  function: "processorFunction",
  file: "processorFile",
  remote: "processorRemote",
} as const satisfies Record<WorkerTargetInfoDto["processor"], string>;

/** What a queue's Workers panel says when nobody sweeps it. */
export const WORKER_SWEEPS_TEXT = defineMessages("jobs.workerSweeps", {
  /** When no live worker runs housekeeping, but some are too old to say. */
  uncertain:
    "No live worker on this queue reports that it runs housekeeping, and some are too old to say — so there may be nobody doing it.",
  /** When no live worker runs housekeeping. */
  certain: "No live worker on this queue runs housekeeping.",
  /** After either: the queue is untidy, not stuck. */
  consequence:
    "Jobs still run — delayed jobs are promoted and stalled ones recovered — but expired results, repeat series and stale queue state are not swept.",
});
