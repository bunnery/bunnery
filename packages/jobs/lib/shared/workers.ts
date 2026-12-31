/**
 * What a worker can be asked to be, and what can be changed about it.
 *
 * The one place these values are written down. The worker, the control
 * storage, the driver's {@link WorkerInfo} record and the management API's
 * browser-safe contract all describe the same five states and the same
 * twelve settings, and they drift the moment any of them keeps its own copy. This
 * module is pure data — no imports, no side effects — so anything may depend
 * on it, including a module that must stay free of runtime imports and
 * restates these values rather than importing them.
 */

/**
 * Every state a worker reports.
 *
 * - `running` — claiming, or waiting for work to claim.
 * - `paused` — not claiming; jobs in flight carry on, the loop is alive and a
 *   resume is immediate.
 * - `stopping` — a stop was asked for and jobs in flight are still draining.
 * - `stopped` — parked: not claiming, no maintenance, still heartbeating so a
 *   controller can reach it. `run()`'s promise is still pending.
 * - `restarting` — a transient while a configuration change is applied in
 *   place; milliseconds, and no capacity is lost.
 */
export const WORKER_STATES = [
  "running",
  "paused",
  "stopping",
  "stopped",
  "restarting",
] as const;

/** One of {@link WORKER_STATES}. */
export type WorkerState = (typeof WORKER_STATES)[number];

/**
 * The worker settings an override may replace, in the order a form should
 * show them.
 *
 * Every one of them can be applied to a running worker in place, which is why
 * the list is exactly these: an option that could only take effect by
 * rebuilding the worker does not belong here.
 *
 * The last three, {@link ENDPOINT_CONFIG_KEYS}, belong to a worker whose
 * attempts run on a remote executor (`target: { kind: "endpoint" }`): only
 * such a worker reports them, and any other drops an override of one. Where
 * the executor is (its URL) is deliberately not among them: changing where
 * jobs run from a dashboard would make it a remote-code-execution control.
 */
export const WORKER_CONFIG_KEYS = [
  "concurrency",
  "pollInterval",
  "maxBlock",
  "lockDuration",
  "heartbeatInterval",
  "stalledInterval",
  "maxStalledCount",
  "reportInterval",
  "drainDelay",
  "endpointMaxInFlight",
  "endpointBatch",
  "endpointTimeout",
] as const;

/** One of {@link WORKER_CONFIG_KEYS}. */
export type WorkerConfigKey = (typeof WORKER_CONFIG_KEYS)[number];

/**
 * The settings only a worker on a remote executor has. Internal: a reader
 * tells them apart by their presence in a worker's config.
 */
export const ENDPOINT_CONFIG_KEYS = [
  "endpointMaxInFlight",
  "endpointBatch",
  "endpointTimeout",
] as const satisfies readonly WorkerConfigKey[];

/** One of {@link ENDPOINT_CONFIG_KEYS}. */
export type EndpointConfigKey = (typeof ENDPOINT_CONFIG_KEYS)[number];

/**
 * Every editable worker setting, in milliseconds except the counts. The
 * endpoint settings are present only for a worker on a remote executor, and
 * `endpointTimeout` only once its code or the executor's handshake has given
 * one.
 */
export type WorkerConfigValues = Record<
  Exclude<WorkerConfigKey, EndpointConfigKey>,
  number
> &
  Partial<Record<EndpointConfigKey, number>>;

/** An override: the settings it replaces, and nothing else. */
export type WorkerConfigPatch = Partial<WorkerConfigValues>;

/** What one setting must stay within. */
export interface WorkerConfigBound {
  /** The smallest value accepted, inclusive. */
  min: number;
  /** The largest value accepted, inclusive. */
  max: number;
}

/**
 * What an override may set each setting to. Exported so a UI builds its form
 * from the same numbers the worker enforces.
 *
 * Two of them are narrower than what code may ask for, on purpose:
 * `reportInterval` cannot be `0` remotely, because a worker that stops
 * reporting vanishes from the inventory and can never be reached again; and
 * `heartbeatInterval` is additionally bounded by
 * {@link workerConfigCrossFieldIssue} against the effective `lockDuration`,
 * because a renewal slower than the lock lets a running job's lock lapse and
 * the stalled sweep run it twice.
 */
export const WORKER_CONFIG_BOUNDS: Readonly<
  Record<WorkerConfigKey, WorkerConfigBound>
> = Object.freeze({
  concurrency: { min: 1, max: 1_000 },
  pollInterval: { min: 10, max: 3_600_000 },
  maxBlock: { min: 10, max: 3_600_000 },
  lockDuration: { min: 1_000, max: 86_400_000 },
  heartbeatInterval: { min: 100, max: 43_200_000 },
  stalledInterval: { min: 1_000, max: 86_400_000 },
  maxStalledCount: { min: 0, max: 100 },
  reportInterval: { min: 1_000, max: 600_000 },
  drainDelay: { min: 0, max: 86_400_000 },
  endpointMaxInFlight: { min: 1, max: 1_000 },
  endpointBatch: { min: 1, max: 1_000 },
  endpointTimeout: { min: 1_000, max: 86_400_000 },
});

/** The settings that must be whole numbers; the rest are milliseconds. */
const WORKER_CONFIG_INTEGERS: ReadonlySet<WorkerConfigKey> = new Set([
  "concurrency",
  "maxStalledCount",
  "endpointMaxInFlight",
  "endpointBatch",
]);

/** Whether `key` is one of {@link ENDPOINT_CONFIG_KEYS}. */
export function isEndpointConfigKey(key: string): key is EndpointConfigKey {
  return (ENDPOINT_CONFIG_KEYS as readonly string[]).includes(key);
}

/** Whether `value` is one of {@link WORKER_CONFIG_KEYS}. */
export function isWorkerConfigKey(value: string): value is WorkerConfigKey {
  return (WORKER_CONFIG_KEYS as readonly string[]).includes(value);
}

/** Whether `value` is one of {@link WORKER_STATES}. */
export function isWorkerState(value: string): value is WorkerState {
  return (WORKER_STATES as readonly string[]).includes(value);
}

/**
 * Why `value` is not acceptable for `key`, or `null` when it is.
 *
 * A message rather than a thrown error: an override is applied field by
 * field, and one bad field must never stop a worker from running or from
 * applying the others.
 */
export function workerConfigIssue(
  key: WorkerConfigKey,
  value: unknown,
): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return `${key} must be a finite number`;
  }

  if (WORKER_CONFIG_INTEGERS.has(key) && !Number.isInteger(value)) {
    return `${key} must be a whole number`;
  }

  const { min, max } = WORKER_CONFIG_BOUNDS[key];

  if (value < min || value > max) {
    return `${key} must be between ${min} and ${max}`;
  }

  return null;
}

/**
 * Why a whole set of settings cannot hold together, or `null` when it can.
 *
 * The one rule that spans two fields: a lock renewed less often than half the
 * time it lives can lapse under a job that is still running. Checked against
 * the *merged* effective values, because an override of either field alone is
 * enough to break the pair.
 */
export function workerConfigCrossFieldIssue(
  values: Pick<WorkerConfigValues, "heartbeatInterval" | "lockDuration">,
): {
  /** Which field to blame. */ key: WorkerConfigKey;
  /** Why. */ message: string;
} | null {
  if (values.heartbeatInterval > values.lockDuration / 2) {
    return {
      key: "heartbeatInterval",
      message: `heartbeatInterval must be at most half of lockDuration (${Math.floor(
        values.lockDuration / 2,
      )}ms)`,
    };
  }

  return null;
}

/** What a worker `control` event says a controller asked for. */
export const WORKER_CONTROL_ACTIONS = [
  "pause",
  "resume",
  "stop",
  "start",
  "config",
  "reset",
] as const;

/** One of {@link WORKER_CONTROL_ACTIONS}. */
export type WorkerControlAction = (typeof WORKER_CONTROL_ACTIONS)[number];

/** The names of the events the `worker` event kind carries. */
export const WORKER_EVENT_TYPES = ["control", "state", "config"] as const;

/** One of {@link WORKER_EVENT_TYPES}. */
export type WorkerEventName = (typeof WORKER_EVENT_TYPES)[number];

/**
 * The lifecycle instruction a controller may record against a worker: what it
 * should be, rather than what it is. `stopping` and `restarting` are states a
 * worker passes through, never things to ask for.
 */
export type WorkerDesiredState = Exclude<
  WorkerState,
  "stopping" | "restarting"
>;

/**
 * How long a stop lasts.
 *
 * - `process` (the default) — the stop is recorded against the worker's
 *   **incarnation**, so a process restart brings it back running. A deployment
 *   must not come back with every worker silently stopped.
 * - `key` — the stop is recorded against the worker's stable key as well, and
 *   a worker with that key applies it at startup. "Stopped until somebody
 *   starts it", across restarts and replicas.
 */
export const WORKER_STOP_PERSISTENCE = ["process", "key"] as const;

/** One of {@link WORKER_STOP_PERSISTENCE}. */
export type WorkerStopPersistence = (typeof WORKER_STOP_PERSISTENCE)[number];

/**
 * Every value a worker record's `target.kind` can take, for a reader to
 * enumerate: the three local targets, `"container"` for a `ContainerTarget`
 * (a fresh container per attempt), and `"custom"` for a
 * `WorkerTargetFactory`. A closed list a UI can switch on — though a reader
 * meeting a kind it does not know should show the raw string, since a later
 * version may add one.
 */
export const WORKER_TARGET_KINDS = [
  "in-process",
  "worker-thread",
  "child-process",
  "container",
  "endpoint",
  "custom",
] as const;

/** One of {@link WORKER_TARGET_KINDS}. */
export type WorkerTargetKind = (typeof WORKER_TARGET_KINDS)[number];

/**
 * A worker's target as its heartbeat record describes it: what it is, never
 * the option it was built from — a factory cannot be serialised.
 *
 * The combinations that occur, since a function cannot be sent to a thread,
 * a process or a container: `"in-process"` with `"function"` or `"file"`;
 * `"worker-thread"`, `"child-process"` and `"container"` with `"file"` only;
 * `"endpoint"` with `"remote"` only; `"custom"` with `"function"` or `"file"`.
 */
export interface WorkerTargetInfo {
  /**
   * Where the attempts run: `"in-process"`, `"worker-thread"`,
   * `"child-process"`, `"container"`, `"endpoint"` (a remote executor), or
   * `"custom"` for a `WorkerTargetFactory`. One of
   * {@link WORKER_TARGET_KINDS}. A reader meeting a kind it does not know
   * shows the raw string: a later version may add one.
   */
  kind: WorkerTargetKind;
  /**
   * Whether the attempts run a function, a processor file, or the handlers
   * of a remote executor. The pairs that occur: `"in-process"` +
   * `"function"` | `"file"`; `"worker-thread"` + `"file"`;
   * `"child-process"` + `"file"`; `"container"` + `"file"`; `"endpoint"` +
   * `"remote"`; `"custom"` + `"function"` | `"file"`. A function is never
   * sent to a thread, a process or a container, so those kinds with
   * `"function"` do not occur.
   */
  processor: "function" | "file" | "remote";
  /** For `"custom"`: the executor's own `name`. Absent for every other kind. */
  name?: string;
  /**
   * For `"container"`: the image each attempt runs in, as configured (a
   * digest when the target was given one), and the OCI runtime it asked for.
   * Never the container's environment. Absent for every other kind.
   */
  container?: {
    /** The image, exactly as the target names it: `name@sha256:…` or `name:tag`. */
    image: string;
    /** The OCI runtime the target asked for, e.g. `"runsc"`; absent for the engine's default. */
    runtime?: string;
    /** The named network the containers join; absent for none (`--network=none`), and from a worker too old to say. */
    network?: string;
    /**
     * The containers the worker keeps for its attempts, counted when the
     * record was written. Absent from a worker too old to say.
     */
    pool?: {
      /**
       * `"never"`: a fresh container per attempt, from spares started ahead.
       * `"worker"`: containers reused across attempts, for trusted code.
       */
      reuse: "never" | "worker";
      /** For `"never"`: how many spares the worker keeps started and waiting. Absent for `"worker"`. */
      spares?: number;
      /** Containers started and waiting for an attempt. */
      idle: number;
      /** Containers being started, with no attempt yet. */
      starting: number;
      /** Containers running an attempt. */
      busy: number;
      /** Containers started since the worker began, every state counted. */
      started: number;
    };
  };
  /**
   * For a file processor: the absolute path it resolved to. The management
   * API omits it unless `serialize.exposeProcessorFiles` is on, since a path
   * is deployment detail.
   */
  file?: string;
  /**
   * For `"endpoint"`: where the remote executor is, with nothing past the
   * authority, e.g. `https://media.example.run.app`. Never a path, a query
   * or credentials. The management API omits it unless
   * `serialize.exposeEndpoints` is on, since an address is infrastructure.
   */
  endpoint?: string;
  /**
   * For `"endpoint"`: what the remote executor said about itself in its
   * handshake, and how it has been answering. Absent until the worker has
   * had one verified answer from it.
   */
  remote?: {
    /** The binding in use: `"http"` (one signed request per invoke, answered at its end), `"http-stream"` (answered with a stream of frames as the job runs), `"sse"` (sessions over an event stream and signed requests), `"ws"` (sessions over a WebSocket the worker dials), `"tcp"` (sessions over TCP, TLS or a Unix socket), `"udp"` (sessions over UDP, experimental), `"ws-reverse"`, `"tcp-reverse"` or `"udp-reverse"` (sessions the executors open, when the worker listens), or the binding a provider's execute facet names. A later version may add others. */
    binding: string;
    /** The executor's declared name, e.g. `"orders-cf"`, when it gave one. */
    name?: string;
    /** The protocol version the two sides agreed on. */
    protocol: number;
    /** The runtime the executor reported, e.g. `"bun"` or `"workerd"`, when it gave one. */
    runtime?: string;
    /** The job names the executor said it can run; `["*"]` for any name. */
    names?: string[];
    /** When the last verified answer arrived, epoch ms: a handshake or an invoke's result. */
    lastSeenAt: number;
    /** Transport failures in a row; `0` while the executor is answering. */
    failures: number;
    /**
     * How the executor is doing, and the evidence for it: whether its
     * canary (a synthetic job through its whole path) passes, whether it
     * says it is ready, and what the platform says. Present on every record
     * this version writes; absent on one an older version wrote.
     */
    health?: {
      /**
       * `healthy`; `degraded` (working, with a caveat: `reason`);
       * `unhealthy` (the breaker is open: no work is sent); or `unknown`
       * (nothing proved yet).
       */
      state: "healthy" | "degraded" | "unhealthy" | "unknown";
      /**
       * Why, when not `healthy`: `breaker-open`; `canary-failed`;
       * `no-capacity` (it says it is not ready, or has no free slot);
       * `canary-slow` (more than half of `canaryTimeoutMs`); `buffering`
       * (something on the way holds streams back); `not-functionally-probed`
       * (no canary: only its readiness answers); `no-in-attempt-reporting`
       * (answered once, at the end, so nothing is heard while a job runs).
       */
      reason?:
        | "buffering"
        | "no-in-attempt-reporting"
        | "canary-failed"
        | "canary-slow"
        | "no-capacity"
        | "breaker-open"
        | "not-functionally-probed";
      /** The last round trip of a readiness question, in ms. */
      rttMs?: number;
      /** The capacity the executor last reported. */
      capacity?: {
        /** Attempts running there. */
        inFlight: number;
        /** The most it runs at once. */
        max: number;
        /** Whether it takes new work. */
        accepting: boolean;
      };
      /** The last canary. */
      canary?: {
        /** When it ended, epoch ms. */
        at: number;
        /** Whether it passed. */
        ok: boolean;
        /** How long it took, in ms. */
        latencyMs: number;
        /** Why it failed. */
        detail?: string;
      };
      /** The platform's own answer, when the target's `health.probePlatform` is on. */
      platform?: {
        /** Whether the platform reports itself up. */
        ok: boolean;
        /** What it said. */
        detail?: string;
        /** How long the probe took, in ms. */
        latencyMs?: number;
        /** When it was asked, epoch ms. */
        at: number;
      };
    };
    /**
     * For a provider whose facet carries sessions: how many are open now,
     * and how many were resumed or lost since the worker started.
     */
    sessions?: {
      /** Open now. */
      open: number;
      /** Resumed after a drop. */
      resumed: number;
      /** Lost: dropped with no resumption. */
      lost: number;
    };
  };
}

/**
 * Where a summoned worker came from, as its heartbeat record carries it
 * (`WorkerInfo.summon`) and as `BunQueueWorkerOptions.summon` takes it.
 * Usually built by `summonedFromArgs()` from the `--bun-jobs-summon-*=`
 * command-line arguments a summon passes.
 *
 * A worker writes only these six fields, whatever else the object it was
 * given carries: `summonedFromArgs()`'s `namespace`, `queue`, `queues`,
 * `maxLifetimeMs` and `graceMs` configure the worker and never reach the
 * record. Nothing in it is defaulted: a field the summoner did not pass is
 * absent. The record may carry one more, `resolvedMode`, which is the
 * worker's own and never an option: see {@link WorkerSummonInfo}.
 */
export interface WorkerSummonProvenance {
  /**
   * The summon attempt's id. Required: a worker counts as summoned only when
   * it has one, and the controller releases the attempt whose id a live
   * record carries.
   */
  id: string;
  /** The summoner's kind, e.g. `"ecs"` or `"fly"`: what a UI badge names. */
  kind?: string;
  /**
   * The platform's own name for this unit (a task ARN, a Fly machine id),
   * when the worker knows it. Infrastructure detail — an ECS task ARN
   * contains the AWS account id — so the management API withholds it unless
   * `serialize.exposeSummonHandles` is on (default `false`).
   */
  handle?: string;
  /**
   * The mode **as requested by the summoner**: `"exit-on-idle"` (exit once
   * the queue has been idle long enough), `"until-stopped"` (never exit on
   * idle, for a platform that restarts an exited service) or
   * `"in-invocation"` (live inside one serverless invocation). Absent when
   * the summoner requested none — never defaulted. It is what was asked
   * for, not what the worker is doing: the worker's own resolved mode is to
   * be reported separately, from a getter on the running worker, the way
   * the record's `sweeps` is written from what the worker actually arms. A
   * reader meeting a mode it does not know shows the raw string: a later
   * version may add one.
   */
  mode?: "exit-on-idle" | "until-stopped" | "in-invocation";
  /**
   * The latest the worker should stop, epoch ms, **as requested by the
   * summoner**: computed at start from the requested maximum lifetime, on
   * the worker's own clock (a summon passes a duration, never a timestamp).
   * Absent when none was requested — never defaulted.
   */
  deadlineAt?: number;
  /**
   * The summon group whose shared unit this worker belongs to, when the unit
   * was summoned for several queues (`--bun-jobs-summon-group=`): what a
   * Workers page shows as "unit of media". Absent for a unit summoned for
   * one queue, and never defaulted.
   */
  group?: string;
}

/**
 * A summoned worker's `summon` as its heartbeat record carries it
 * (`WorkerInfo.summon`): the provenance it was given, and what the worker
 * itself resolved from it. A separate type from
 * {@link WorkerSummonProvenance}, which is also what
 * `BunQueueWorkerOptions.summon` takes, because the fields below are the
 * worker's to report and never an option.
 */
export interface WorkerSummonInfo extends WorkerSummonProvenance {
  /**
   * The mode the worker actually runs in, as `runSummoned` resolved it: its
   * `mode` option, else the summoner's requested `mode`, else
   * `"exit-on-idle"`. Unlike `mode`, which is only what the summoner asked
   * for, this is what the worker is doing, so a record may carry
   * `resolvedMode: "exit-on-idle"` with no `mode` at all. Absent on a worker
   * not run by `runSummoned`, and on one too old to say. Set once, before the
   * worker starts, and never changed after. A reader meeting a mode it does
   * not know shows the raw string: a later version may add one.
   */
  resolvedMode?: "exit-on-idle" | "until-stopped" | "in-invocation";
}

/** How a worker hears about a control change. */
export type WorkerControlMode = "subscribe" | "poll";
