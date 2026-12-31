/**
 * Readers for the records a driver stores as JSON and parses back: a run,
 * a queued trigger, a repeat, a job and its options, a run-log line.
 *
 * Each checks what its shape needs, field by field, one level deep: the
 * fields' kinds (string, number, …) and the members of the small fixed sets
 * (a job's state, a log line's stream). Values that are JSON by contract (a
 * job's data, progress and result, a run's result) are taken as the JSON
 * `parseJson` answered, with no further walk, since these readers sit on the
 * claim, complete and read paths. A record that does not fit is refused with
 * a `TypeError` naming where it was read from.
 */
import type { JsonObject, JsonValue } from "@bunnery/common/contract";
import { LOG_LEVELS } from "@bunnery/common";
import { RUN_LOG_STREAMS } from "../shared/constants";
import type {
  JobFlow,
  JobRecord,
  JobRef,
  LockInfo,
  QueueStateEntry,
  WorkerInfo,
  QueuedTrigger,
  RepeatRecord,
  ResolvedJobOptions,
  RunLogLine,
  RunRecord,
  RunSource,
  RunStatus,
  StoredJobOptions,
} from "./driver";
import { isJobState, isWorkerInfo } from "./readers";
import { safeJsonParse } from "../shared/json";
import { DEFAULT_JOB_OPTIONS } from "../queue/options";
import type { SerializedError } from "@bunnery/common";

/** A field's kinds, as bits: a field fits when its kind's bit is set. */
export const STRING = 1;
/** See {@link STRING}. */
export const NUMBER = 2;
/** See {@link STRING}. */
export const BOOLEAN = 4;
/** A JSON object (not an array, not `null`). See {@link STRING}. */
export const OBJECT = 8;
/** See {@link STRING}. */
export const ARRAY = 16;
/** See {@link STRING}. */
export const NULL = 32;
/** The field is not there. See {@link STRING}. */
export const ABSENT = 64;
/** Any JSON value, or none: a field that is JSON by contract. */
export const ANY = 127;

/** How one field is checked: kind bits, or a test of its value. */
export type FieldCheck = number | ((field: JsonValue | undefined) => boolean);

/** A check for every field of `T`, required and optional alike. */
export type Shape<T> = { readonly [K in keyof T]-?: FieldCheck };

/** The kind bit of one field's value. */
function kindOf(field: JsonValue | undefined): number {
  if (field === undefined) {
    return ABSENT;
  }
  if (field === null) {
    return NULL;
  }
  switch (typeof field) {
    case "string":
      return STRING;
    case "number":
      return NUMBER;
    case "boolean":
      return BOOLEAN;
    default:
      return Array.isArray(field) ? ARRAY : OBJECT;
  }
}

/** Whether a JSON value is an object: not an array, not `null`. */
export function isJsonObject(
  value: JsonValue | undefined,
): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A check that passes the members of `list`, and absence when `optional`. */
export function oneOf(
  list: readonly (string | number | boolean)[],
  optional = false,
): (field: JsonValue | undefined) => boolean {
  return (field) =>
    (optional && field === undefined) || list.some((each) => each === field);
}

/** Whether a JSON value is an object whose every field passes `shape`. */
export function hasShape<T>(
  value: JsonValue | undefined,
  shape: Shape<T>,
): value is JsonObject & T {
  if (!isJsonObject(value)) {
    return false;
  }
  for (const key in shape) {
    if (!fits(shape[key], value[key])) {
      return false;
    }
  }
  return true;
}

/** Whether one field passes its check. */
function fits(check: FieldCheck, field: JsonValue | undefined): boolean {
  return typeof check === "number"
    ? (check & kindOf(field)) !== 0
    : check(field);
}

/**
 * A JSON value read as `T` through `shape`, or a `TypeError` naming `at` and
 * what it should have been.
 */
export function readShape<T>(
  value: JsonValue | undefined,
  shape: Shape<T>,
  at: string,
  what: string,
): T {
  if (!hasShape<T>(value, shape)) {
    throw new TypeError(`${at} is not ${what}`);
  }
  return value;
}

/** Every way a run starts. */
const RUN_SOURCE_LIST = [
  "schedule",
  "manual",
  "queued",
  "resume",
] as const satisfies readonly RunSource[];

/** Every way a run ends, and `running`. */
const RUN_STATUS_LIST = [
  "running",
  "success",
  "failed",
  "timeout",
  "killed",
] as const satisfies readonly RunStatus[];

/**
 * A run record's fields. `mode` is checked as text: a store written by an
 * older version may hold an older spelling, which the API translates.
 */
const RUN_RECORD_SHAPE: Shape<RunRecord> = {
  runId: STRING,
  runnerId: STRING,
  attempt: NUMBER,
  source: oneOf(RUN_SOURCE_LIST),
  mode: STRING,
  host: STRING,
  pid: NUMBER | ABSENT,
  startedAt: NUMBER,
  finishedAt: NUMBER | ABSENT,
  durationMs: NUMBER | ABSENT,
  status: oneOf(RUN_STATUS_LIST),
  exitCode: NUMBER | NULL | ABSENT,
  signal: STRING | NULL | ABSENT,
  error: OBJECT | ABSENT,
  result: ANY,
  detached: BOOLEAN | ABSENT,
  logLines: NUMBER | ABSENT,
  logsDropped: NUMBER | ABSENT,
};

/** A runner's history entry, as `recordRun` stored it. */
export function readRunRecord(value: JsonValue, at: string): RunRecord {
  return readShape<RunRecord>(value, RUN_RECORD_SHAPE, at, "a run record");
}

/** A queued trigger's fields. */
const QUEUED_TRIGGER_SHAPE: Shape<QueuedTrigger> = {
  id: STRING,
  args: ANY,
  source: oneOf(["schedule", "manual"]),
  requestedAt: NUMBER,
  requestedBy: STRING,
  force: BOOLEAN | ABSENT,
};

/** A runner's queued trigger, as `pushQueuedTrigger` stored it. */
export function readQueuedTrigger(value: JsonValue, at: string): QueuedTrigger {
  return readShape<QueuedTrigger>(
    value,
    QUEUED_TRIGGER_SHAPE,
    at,
    "a queued trigger",
  );
}

/** A retention setting: `true`, `false`, a count or `{ count, ttl }`. */
const RETENTION = BOOLEAN | NUMBER | OBJECT;

/** A job's resolved options' fields. */
const RESOLVED_OPTIONS_SHAPE: Shape<ResolvedJobOptions> = {
  priority: NUMBER,
  attempts: NUMBER,
  backoff: NUMBER | OBJECT,
  timeout: NUMBER,
  removeOnComplete: RETENTION,
  removeOnFail: RETENTION,
  keepStacktraces: NUMBER,
  deadLetter: STRING | ABSENT,
  keepLogs: NUMBER | ABSENT,
  ignoreFailure: BOOLEAN | ABSENT,
};

/** A job's stored options' fields: the resolved ones and the mask. */
const STORED_OPTIONS_SHAPE: Shape<StoredJobOptions> = {
  ...RESOLVED_OPTIONS_SHAPE,
  explicit: NUMBER | ABSENT,
};

/** Each stored option's kind, every one of them allowed to be absent. */
const PARTIAL_OPTIONS_SHAPE: Shape<Partial<StoredJobOptions>> = {
  priority: NUMBER | ABSENT,
  attempts: NUMBER | ABSENT,
  backoff: NUMBER | OBJECT | ABSENT,
  timeout: NUMBER | ABSENT,
  removeOnComplete: RETENTION | ABSENT,
  removeOnFail: RETENTION | ABSENT,
  keepStacktraces: NUMBER | ABSENT,
  deadLetter: STRING | ABSENT,
  keepLogs: NUMBER | ABSENT,
  ignoreFailure: BOOLEAN | ABSENT,
  explicit: NUMBER | ABSENT,
};

/**
 * A job's options, as they were stored with it. A record an older version
 * wrote may hold only some of them (the ones its caller chose); each one
 * there is checked, and the missing ones read as the built-in defaults. A
 * record with all of them is answered as it is, with no copy.
 */
export function readStoredJobOptions(
  value: JsonValue | undefined,
  at: string,
): StoredJobOptions {
  if (hasShape<StoredJobOptions>(value, STORED_OPTIONS_SHAPE)) {
    return value;
  }
  const options = withoutStrayMask(value);
  if (options !== value) {
    return readStoredJobOptions(options, at);
  }
  const given = readShape<Partial<StoredJobOptions>>(
    value,
    PARTIAL_OPTIONS_SHAPE,
    at,
    "a job's options",
  );
  return { ...DEFAULT_JOB_OPTIONS, ...given };
}

/**
 * Stored options without an `explicit` mask that is not a number, which no
 * version writes and every reader of the mask already treats as absent (a job
 * with no mask). Anything else is answered as it is.
 */
function withoutStrayMask(value: JsonValue | undefined): JsonValue | undefined {
  if (
    !isJsonObject(value) ||
    value.explicit === undefined ||
    typeof value.explicit === "number"
  ) {
    return value;
  }
  const { explicit: _stray, ...options } = value;
  return options;
}

/** A repeat's fields. */
const REPEAT_RECORD_SHAPE: Shape<RepeatRecord> = {
  key: STRING,
  name: STRING,
  data: ANY,
  // Checked by kind here; read whole by {@link readRepeatRecord}.
  opts: (field) =>
    hasShape<Partial<StoredJobOptions>>(field, PARTIAL_OPTIONS_SHAPE),
  cron: STRING | ABSENT,
  tz: STRING | ABSENT,
  every: NUMBER | ABSENT,
  startAt: NUMBER | ABSENT,
  endAt: NUMBER | ABSENT,
  limit: NUMBER | ABSENT,
  catchUp: BOOLEAN | ABSENT,
  count: NUMBER,
  nextRunAt: NUMBER | NULL,
  nextJobId: STRING | NULL,
  createdAt: NUMBER,
  updatedAt: NUMBER,
};

/** A repeat, as `upsertRepeat` stored it. */
export function readRepeatRecord(value: JsonValue, at: string): RepeatRecord {
  const stored = isJsonObject(value) ? value.opts : undefined;
  if (!hasShape<RepeatRecord>(value, REPEAT_RECORD_SHAPE)) {
    throw new TypeError(`${at} is not a repeat record`);
  }
  const opts = readStoredJobOptions(stored, `${at} opts`);
  return opts === value.opts ? value : { ...value, opts };
}

/** A flow's fields: its links, counts and the children's outcomes. */
const JOB_FLOW_SHAPE: Shape<JobFlow> = {
  parent: OBJECT | NULL,
  children: ARRAY,
  pending: NUMBER,
  values: OBJECT,
  failures: OBJECT,
  recorded: BOOLEAN,
};

/** A job's fields. `data`, `progress` and `returnValue` are JSON as stored. */
const JOB_RECORD_SHAPE: Shape<JobRecord> = {
  id: STRING,
  name: STRING,
  data: ANY,
  // Checked by kind here; read whole by {@link readJobRecord}.
  opts: (field) =>
    hasShape<Partial<StoredJobOptions>>(field, PARTIAL_OPTIONS_SHAPE),
  state: (field) => isJobState(field),
  priority: NUMBER,
  runAt: NUMBER,
  createdAt: NUMBER,
  processedOn: NUMBER | NULL,
  finishedOn: NUMBER | NULL,
  expiresAt: NUMBER | NULL,
  attemptsMade: NUMBER,
  maxAttempts: NUMBER,
  stalledCount: NUMBER,
  attemptResets: NUMBER | ABSENT,
  progress: ANY,
  returnValue: ANY,
  failedReason: OBJECT | NULL,
  stacktrace: ARRAY,
  lockToken: STRING | NULL,
  lockExpiresAt: NUMBER | NULL,
  workerId: STRING | NULL,
  processedBy: OBJECT | NULL | ABSENT,
  repeatKey: STRING | NULL,
  flow: (field) => field === null || hasShape<JobFlow>(field, JOB_FLOW_SHAPE),
};

/** A job, as a driver that stores whole records wrote it. */
export function readJobRecord(value: JsonValue, at: string): JobRecord {
  const stored = isJsonObject(value) ? value.opts : undefined;
  if (!hasShape<JobRecord>(value, JOB_RECORD_SHAPE)) {
    throw new TypeError(`${at} is not a job record`);
  }
  const opts = readStoredJobOptions(stored, `${at} opts`);
  return opts === value.opts ? value : { ...value, opts };
}

/** A run-log line's fields. */
const RUN_LOG_LINE_SHAPE: Shape<RunLogLine> = {
  seq: NUMBER,
  stream: oneOf(RUN_LOG_STREAMS),
  at: NUMBER,
  text: STRING,
  level: oneOf(LOG_LEVELS, true),
  truncated: oneOf([true], true),
};

/** A run-log line's fields but its number, which some stores keep apart. */
const RUN_LOG_ENTRY_SHAPE: Shape<Omit<RunLogLine, "seq">> = {
  stream: RUN_LOG_LINE_SHAPE.stream,
  at: RUN_LOG_LINE_SHAPE.at,
  text: RUN_LOG_LINE_SHAPE.text,
  level: RUN_LOG_LINE_SHAPE.level,
  truncated: RUN_LOG_LINE_SHAPE.truncated,
};

/** Whether a parsed line is a run-log line, as `appendRunLog` stored it. */
export function isRunLogLine(
  value: JsonValue | undefined,
): value is JsonObject & RunLogLine {
  return hasShape<RunLogLine>(value, RUN_LOG_LINE_SHAPE);
}

/** Whether a parsed entry is a run-log line without its number. */
export function isRunLogEntry(
  value: JsonValue | undefined,
): value is JsonObject & Omit<RunLogLine, "seq"> {
  return hasShape<Omit<RunLogLine, "seq">>(value, RUN_LOG_ENTRY_SHAPE);
}

/** A serialised error's fields. */
const SERIALIZED_ERROR_SHAPE: Shape<SerializedError> = {
  name: STRING,
  message: STRING,
  stack: STRING | ABSENT,
  code: STRING | NUMBER | ABSENT,
  cause: OBJECT | ABSENT,
  data: OBJECT | ABSENT,
};

/** Whether a parsed value is a serialised error, as `serializeError` made it. */
export function isSerializedError(
  value: JsonValue | undefined,
): value is JsonObject & SerializedError {
  return hasShape<SerializedError>(value, SERIALIZED_ERROR_SHAPE);
}

/** A serialised error, or a `TypeError` naming `at`. */
export function readSerializedError(
  value: JsonValue,
  at: string,
): SerializedError {
  return readShape<SerializedError>(
    value,
    SERIALIZED_ERROR_SHAPE,
    at,
    "a serialised error",
  );
}

/** A list of serialised errors (a job's stack traces), or a `TypeError`. */
export function readSerializedErrors(
  value: JsonValue,
  at: string,
): SerializedError[] {
  if (!Array.isArray(value)) {
    throw new TypeError(`${at} is not a list of serialised errors`);
  }
  return value.map((each, index) =>
    readSerializedError(each, `${at}[${index}]`),
  );
}

/** Whether a parsed value is a job's stored options. */
export function isStoredJobOptions(
  value: JsonValue | undefined,
): value is JsonObject & StoredJobOptions {
  return hasShape<StoredJobOptions>(value, STORED_OPTIONS_SHAPE);
}

/** Whether a parsed value fits one stored option, `key`. */
export function isStoredJobOption<K extends keyof StoredJobOptions>(
  key: K,
  value: JsonValue | undefined,
): value is JsonValue & StoredJobOptions[K] {
  return fits(STORED_OPTIONS_SHAPE[key], value);
}

/** A flow reference's fields. */
const JOB_REF_SHAPE: Shape<JobRef> = { queue: STRING, id: STRING };

/** Whether a parsed value is a flow reference. */
export function isJobRef(
  value: JsonValue | undefined,
): value is JsonObject & JobRef {
  return hasShape<JobRef>(value, JOB_REF_SHAPE);
}

/** A list of flow references, or a `TypeError` naming `at`. */
export function readJobRefs(value: JsonValue, at: string): JobRef[] {
  if (!Array.isArray(value)) {
    throw new TypeError(`${at} is not a list of flow references`);
  }
  return value.map((each, index) => {
    if (!isJobRef(each)) {
      throw new TypeError(`${at}[${index}] is not a flow reference`);
    }
    return each;
  });
}

/**
 * Stored JSON text read through `read`: `null` when there is no text, it
 * does not parse, or it is JSON's `null`, as the drivers' lenient reads have
 * always answered; a value of the wrong shape is `read`'s `TypeError`.
 */
export function readStored<T>(
  text: string | null | undefined,
  read: (value: JsonValue, at: string) => T,
  at: string,
): T | null {
  const value = safeJsonParse(text, null);
  return value === null ? null : read(value, at);
}

/** A run lock's holder and expiry, as `acquireLock` wrote them. */
export function readLockInfo(value: JsonValue, at: string): LockInfo {
  return readShape<LockInfo>(
    value,
    { token: STRING, expiresAt: NUMBER },
    at,
    "a lock",
  );
}

/** A worker's registration, as `registerWorker` stored it. */
export function readWorkerInfo(value: JsonValue, at: string): WorkerInfo {
  if (!isWorkerInfo(value)) {
    throw new TypeError(`${at} is not a worker's registration`);
  }
  return value;
}

/** A queue-state entry: its value, JSON as stored, and its version. */
export function readQueueStateEntry(
  value: JsonValue,
  at: string,
): QueueStateEntry {
  return readShape<QueueStateEntry>(
    value,
    { value: ANY, version: NUMBER },
    at,
    "a queue-state entry",
  );
}

/** A runner's state as a driver stores it, every part present. */
export interface StoredRunnerState {
  /** The runner's named fields, as text. */
  fields: Record<string, string>;
  /** Its recent runs, newest last. */
  history: RunRecord[];
  /** Triggers waiting for a free slot. */
  queued: QueuedTrigger[];
}

/** A queue's metadata document: whether it is paused, among its other fields. */
export function readQueueMeta(
  value: JsonValue,
  at: string,
): { paused?: boolean } {
  return readShape<{ paused?: boolean }>(
    value,
    { paused: BOOLEAN | ABSENT },
    at,
    "a queue's metadata",
  );
}

/** A runner's state document: its fields, history and queued triggers. */
export function readRunnerState(
  value: JsonValue,
  at: string,
): StoredRunnerState {
  if (!isJsonObject(value)) {
    throw new TypeError(`${at} is not a runner's state`);
  }
  const { fields, history, queued } = value;
  const texts: Record<string, string> = {};
  if (fields !== undefined) {
    if (!isJsonObject(fields)) {
      throw new TypeError(`${at} fields is not a record of text`);
    }
    for (const [name, text] of Object.entries(fields)) {
      if (typeof text !== "string") {
        throw new TypeError(`${at} fields.${name} is not text`);
      }
      texts[name] = text;
    }
  }
  const list = (entries: JsonValue | undefined, name: string): JsonValue[] => {
    if (entries === undefined) {
      return [];
    }
    if (!Array.isArray(entries)) {
      throw new TypeError(`${at} ${name} is not a list`);
    }
    return entries;
  };
  return {
    fields: texts,
    history: list(history, "history").map((entry, index) =>
      readRunRecord(entry, `${at} history[${index}]`),
    ),
    queued: list(queued, "queued").map((entry, index) =>
      readQueuedTrigger(entry, `${at} queued[${index}]`),
    ),
  };
}

/**
 * A stored flow document as a {@link JobFlow}, or `null` when it is not an
 * object. A missing part reads as empty (no parent, no children, nothing
 * pending, recorded `false`), so a document written without one still gives
 * the flow paths the objects and arrays they index into; a part of the wrong
 * kind is a `TypeError` naming `at`.
 */
export function readFlowDocument(value: JsonValue, at: string): JobFlow | null {
  if (!isJsonObject(value)) {
    return null;
  }
  const parent = value.parent ?? null;
  if (parent !== null && !isJobRef(parent)) {
    throw new TypeError(`${at} parent is not a flow reference`);
  }
  const values = value.values ?? {};
  if (!isJsonObject(values)) {
    throw new TypeError(`${at} values is not a record of results`);
  }
  const stored = value.failures ?? {};
  if (!isJsonObject(stored)) {
    throw new TypeError(`${at} failures is not a record of failures`);
  }
  const failures: Record<string, SerializedError> = {};
  for (const [child, failure] of Object.entries(stored)) {
    failures[child] = readSerializedError(failure, `${at} failures.${child}`);
  }
  return {
    parent,
    children:
      value.children === undefined
        ? []
        : readJobRefs(value.children, `${at} children`),
    pending: Number(value.pending ?? 0),
    values,
    failures,
    recorded: value.recorded === true,
  };
}
