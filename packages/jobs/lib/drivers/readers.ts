import type { LogLevel } from "@bunnery/common";
import { LOG_LEVELS } from "@bunnery/common";
import type { RunLogStream } from "../shared/constants";
import { RUN_LOG_STREAMS } from "../shared/constants";
import type { DriverEvent, EventKind, EventOfKind } from "../shared/events";
import type { JobState, StoredJobOptions, WorkerInfo } from "./driver";
import { DEFAULT_JOB_OPTIONS } from "../queue/options";

/** Every job state, in the order the contract lists them. */
const JOB_STATE_LIST = [
  "waiting",
  "delayed",
  "active",
  "completed",
  "failed",
  "dead",
  "waiting-children",
] as const satisfies readonly JobState[];

/** Whether `value` is one of the job states. */
export function isJobState<TValue>(value: TValue): value is TValue & JobState {
  return JOB_STATE_LIST.some((state) => state === value);
}

/**
 * A job state a backend handed back: a column, a hash field, a document's
 * field. Anything else is refused with a `TypeError`, since a row whose state
 * is not one of the contract's cannot be placed in any list.
 */
export function readJobState<TValue>(value: TValue): JobState {
  if (isJobState(value)) {
    return value;
  }
  throw new TypeError(`not a job state: ${String(value)}`);
}

/** A stored log line's level: one of the logger's levels, else absent. */
export function readLogLevel<TValue>(value: TValue): LogLevel | undefined {
  return LOG_LEVELS.find((level) => level === value);
}

/** A stored log line's stream; anything not one of them reads as `log`. */
export function readRunLogStream<TValue>(value: TValue): RunLogStream {
  return RUN_LOG_STREAMS.find((stream) => stream === value) ?? "log";
}

/** A text column that may be empty: a string as it is, anything else `null`. */
export function readNullableText<TValue>(value: TValue): string | null {
  return typeof value === "string" ? value : null;
}

/** Whether `event` came from the subsystem `kind` names. */
function isEventOfKind<TKind extends EventKind>(
  event: DriverEvent,
  kind: TKind,
): event is EventOfKind<TKind> {
  return event.kind === kind;
}

/**
 * A subscriber's listener widened to every driver event, for the code below a
 * `subscribe` that works on the envelope rather than on one subsystem's
 * events. It hands on only the events of `kind`, which is all a channel of
 * that kind carries.
 */
export function listenerOfKind<TKind extends EventKind>(
  kind: TKind,
  listener: (event: EventOfKind<TKind>) => void,
): (event: DriverEvent) => void {
  return (event) => {
    if (isEventOfKind(event, kind)) {
      listener(event);
    }
  };
}

/**
 * Whether a queue-state value is a worker's registration, as `registerWorker`
 * stores it: its required fields are checked, and the optional ones are taken
 * as that registration wrote them.
 */
export function isWorkerInfo<TValue>(
  value: TValue,
): value is TValue & WorkerInfo {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "queue" in value &&
    typeof value.queue === "string" &&
    "host" in value &&
    typeof value.host === "string" &&
    "pid" in value &&
    typeof value.pid === "number" &&
    "concurrency" in value &&
    typeof value.concurrency === "number" &&
    "active" in value &&
    typeof value.active === "number" &&
    "paused" in value &&
    typeof value.paused === "boolean" &&
    "startedAt" in value &&
    typeof value.startedAt === "number" &&
    "heartbeatAt" in value &&
    typeof value.heartbeatAt === "number" &&
    "expiresAt" in value &&
    typeof value.expiresAt === "number"
  );
}

/**
 * The options a job reads as when its stored options are missing: the
 * built-in defaults, a fresh copy each time, since a record's options are its
 * own.
 */
export function defaultStoredOptions(): StoredJobOptions {
  return { ...DEFAULT_JOB_OPTIONS };
}
