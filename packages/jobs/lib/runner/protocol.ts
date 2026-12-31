import type { LogLevel, SerializedError } from "@bunnery/common";
import type { JsonObject, JsonValue } from "@bunnery/common/contract";
import type {
  DriverConfig,
  ExecutionMode,
  JobRecord,
  RunSource,
} from "../drivers/index";
import type { LogFields } from "../shared/logger";
import type { RunProgress } from "./types";
import { LOG_LEVELS } from "@bunnery/common/lib/logging";
import { parseJson } from "@bunnery/common/lib/utils/native";
import process from "node:process";
import { readContextValue } from "../shared/errors";

/**
 * The parent/child protocol, shared by the spawn and worker executors.
 *
 * Everything crosses as JSON (`serialization: "json"` for a child process,
 * pre-cloned values for a worker) so a run behaves identically in all three
 * modes — the same payload a handler sees in-process is what it sees in a
 * child, losses included.
 */

/** Protocol version, so a rolling upgrade can tell shapes apart. */
export const PROTOCOL_VERSION = 1;

/** Environment variables every child receives. */
export const CHILD_ENV = {
  /** `"1"` inside a runner child, so a module can skip side effects. */
  marker: "BUN_JOBS_CHILD",
  /**
   * Which executor started it: `"child-process"` or `"worker-thread"`, the
   * run's own `ctx.mode` (unset in-process, where no executor starts
   * anything), or `"container"` inside a `container` target's container,
   * whose context says `"child-process"` (a processor's context carries no
   * mode). Before 1r the values were `"spawn"` and `"worker"`.
   */
  mode: "BUN_JOBS_MODE",
  /** The namespace the run belongs to. */
  namespace: "BUN_JOBS_NAMESPACE",
  /** The runner's id. */
  runnerId: "BUN_JOBS_RUNNER_ID",
  /** The run's id. */
  runId: "BUN_JOBS_RUN_ID",
  /** The handler file to import. */
  file: "BUN_JOBS_FILE",
  /**
   * `"worker"` inside a `container` target's container that runs attempt
   * after attempt (`reuse: "worker"`): its runner starts a fresh thread for
   * each attempt rather than exiting after the first. Unset otherwise.
   */
  reuse: "BUN_JOBS_CONTAINER_REUSE",
} as const;

/** The part of a run context that can cross a process boundary. */
export interface SerializableContext<TArgs = unknown> {
  /** Identifies this run. */
  runId: string;
  /** The runner that started it. */
  runnerId: string;
  /** The runner's display name. */
  runnerName: string;
  /** The namespace the runner belongs to. */
  namespace: string;
  /** 1-based attempt number. */
  attempt: number;
  /** What asked for the run. */
  source: RunSource;
  /** Where the run is executing. */
  mode: ExecutionMode;
  /** When the run started, in epoch milliseconds. */
  startedAt: number;
  /** When the run will be aborted, or `null`. */
  deadline: number | null;
  /** Arguments for this run. */
  args: TArgs;
  /** How the handler can build a driver for the runner's backend. */
  driverConfig?: DriverConfig;
  /**
   * Guard keys (server, database and table names; no credentials) whose SQL
   * collation the runner has already checked, recorded in the child before
   * the handler runs so a driver built for those tables does not warn again.
   * Internal; never on the handler's context. See `collation-guard.ts`.
   */
  collationChecked?: string[];
  /** The handler file to import. */
  file: string;
  /**
   * The run's `closeTimeout`. A spawned child exits itself 500 ms
   * (`SELF_EXIT_MARGIN`) before it runs out, so a value of 500 or less gives
   * its handler no time to unwind; a worker cannot exit itself.
   */
  closeTimeout: number;
  /** Whether the child's logger should be forwarded to the parent. */
  forwardLogs: boolean;
  /**
   * Whether the child should capture its handler's console calls and send
   * them as `output` messages. Set only for a `worker-thread` run, which shares no
   * pipe with its parent; absent means no.
   */
  captureConsole?: boolean;
  /**
   * What the child runs: a runner handler called with a run context (the
   * default), or a queue job processor called with a job and its context.
   */
  kind?: "run" | "job";
  /** The job being processed, when `kind` is `"job"`. */
  job?: JobRecord;
}

/**
 * The key marking a message as part of an isolated job's request and reply
 * channel rather than a user message.
 *
 * A job processor in a child has no driver, so the few job operations that
 * need one — appending to its log, renewing its lock — are asked of the
 * worker, which does have one, and answered back. They ride the existing
 * `message` channel, tagged with this key so they never reach a handler's own
 * `onMessage` listeners.
 */
export const JOB_CHANNEL = "__bunJobsJob";

/**
 * What the worker answers each job-channel operation with, by name: the
 * log's line count for `"log"`, whether the lock is still held for
 * `"heartbeat"`.
 */
export interface JobChannelReplies {
  /** How many lines the job's log keeps after the append. */
  log: number;
  /** Whether the job's lock is still held. */
  heartbeat: boolean;
  /** `job.getChildrenValues()`: completed children's results, keyed `queue:id`, as JSON. */
  childrenValues: Record<string, JsonValue>;
  /**
   * `job.getChildrenFailures()`: the failures of children marked
   * `ignoreFailure`, keyed `queue:id`, serialised to cross the boundary.
   */
  childrenFailures: Record<string, SerializedError>;
}

/** An operation an isolated job can ask of its worker. */
export type JobChannelOperation = keyof JobChannelReplies;

/** A request an isolated job makes of its worker. */
export interface JobChannelRequest {
  /** Marks the message; the operation asked for. */
  [JOB_CHANNEL]: JobChannelOperation;
  /** Pairs the reply with the request. */
  seq: number;
  /** The line to log, for `"log"`. */
  line?: string;
  /**
   * For `"heartbeat"`: how long to extend the lock by, in milliseconds, as
   * `job.extendLock(ms)` asked. Absent for `ctx.heartbeat()` and for a bare
   * `job.extendLock()` / `job.touch()` — and from a child older than this
   * field — in which case the worker renews for its own `lockDuration`, as
   * its heartbeat always has.
   */
  ms?: number;
}

/** What every {@link JobChannelReply} carries, whatever the outcome. */
interface JobChannelReplyBase {
  /** Marks the message as a reply. */
  [JOB_CHANNEL]: "reply";
  /** The request this answers. */
  seq: number;
}

/** A reply carrying the operation's answer. */
export interface JobChannelValueReply extends JobChannelReplyBase {
  /** The answer, shaped per operation as {@link JobChannelReplies} says. */
  value: JobChannelReplies[JobChannelOperation];
  /** Absent: a reply carries a value or an error, never both. */
  error?: never;
}

/**
 * A reply saying the operation failed in the worker. Only operations with no
 * safe fallback answer (reading a flow's children) reply this way; `log` and
 * `heartbeat` answer `0` and `false`.
 */
export interface JobChannelErrorReply extends JobChannelReplyBase {
  /** What the operation threw in the worker, serialised. */
  error: SerializedError;
  /** Absent: a reply carries a value or an error, never both. */
  value?: never;
}

/**
 * The worker's answer to a {@link JobChannelRequest}. A reply with neither a
 * value nor an error breaks the protocol, and the child rejects the request
 * with a `ProtocolError` rather than inventing an answer.
 */
export type JobChannelReply = JobChannelValueReply | JobChannelErrorReply;

/**
 * Messages the parent sends. `TToHandler` is the handler's declared message
 * type, which the wire never checks: a `message`'s `data` is either a user
 * message or a `JobChannelReply`, and the child tells them apart at run time.
 */
export type ParentToChild<TToHandler = unknown> =
  | { t: "start"; runId: string; ctx: SerializableContext }
  | { t: "message"; runId: string; data: TToHandler }
  | {
      t: "close";
      runId: string;
      reason: "timeout" | "stop" | "kill" | "lock-lost";
    };

/**
 * Messages the child sends. `TFromHandler` and `TResult` are the handler's
 * declared message and result types, which the wire never checks.
 */
export type ChildToParent<TFromHandler = unknown, TResult = unknown> =
  | { t: "ready"; pid: number; protocol: number }
  | { t: "started"; runId: string }
  | { t: "progress"; runId: string; value: RunProgress }
  // A user message or a `JobChannelRequest`; the parent tells them apart.
  | { t: "message"; runId: string; data: TFromHandler }
  | {
      t: "log";
      runId: string;
      level: LogLevel;
      message: string;
      fields: LogFields;
    }
  // One console call a `worker-thread` run made, formatted and newline-terminated;
  // sent only when the context asked for `captureConsole`.
  | {
      t: "output";
      runId: string;
      stream: "stdout" | "stderr";
      chunk: string;
    }
  // The handler's return value, after a JSON round trip: nothing about its
  // type survives the crossing.
  | { t: "done"; runId: string; result: TResult }
  | { t: "error"; runId: string; error: SerializedError };

/** Whether the current process is a runner child. */
export function isRunnerChild(): boolean {
  return process.env[CHILD_ENV.marker] === "1";
}

/** Exit code a child uses when it stops itself after a `close`. */
export const CLOSE_EXIT_CODE = 143;

/**
 * A `start` as a `child-process` parent sends it from its main thread,
 * marked so: the child may then have the kernel end it when the parent dies,
 * since on Linux that signal follows the thread that started the child, and
 * only the main thread lasts as long as the process. The mark rides beside
 * the message's own fields, which readers of {@link ParentToChild} ignore.
 */
export type MainThreadStart = Extract<ParentToChild, { t: "start" }> & {
  /** Present, and `true`, only from the parent's main thread. */
  mainThread: true;
};

/**
 * Whether a message from the parent is a whole `start` (as
 * {@link readParentToChild} reads one) marked as sent from its main thread:
 * `false` for anything else, an unmarked `start` included.
 */
export function isMainThreadStart(value: unknown): value is MainThreadStart {
  return (
    readParentToChild(value)?.t === "start" &&
    typeof value === "object" &&
    value !== null &&
    "mainThread" in value &&
    value.mainThread === true
  );
}

/** The reasons a `close` gives, in the order the protocol lists them. */
const CLOSE_REASONS = ["timeout", "stop", "kill", "lock-lost"] as const;

/** The sources a run can have. */
const RUN_SOURCES = [
  "schedule",
  "manual",
  "queued",
  "resume",
] as const satisfies readonly RunSource[];

/** The modes a run can execute in. */
const EXECUTION_MODES = [
  "child-process",
  "worker-thread",
  "in-process",
  "remote",
] as const satisfies readonly ExecutionMode[];

/** Whether a value has a serialised error's `name` and `message`. */
export function isSerializedError(value: unknown): value is SerializedError {
  return (
    typeof value === "object" &&
    value !== null &&
    "name" in value &&
    typeof value.name === "string" &&
    "message" in value &&
    typeof value.message === "string"
  );
}

/** Whether every member of a list is a string. */
function isStringList(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((each) => typeof each === "string")
  );
}

/**
 * Whether a value is the run context a `start` carries: every field the
 * child reads, each of its type. Its `job` and `driverConfig` are checked as
 * objects only, with the job's `id`: the runner's own parent built them from
 * its typed values, and the child hands them on without reading them.
 */
function isSerializableContext(value: unknown): value is SerializableContext {
  return (
    typeof value === "object" &&
    value !== null &&
    "runId" in value &&
    typeof value.runId === "string" &&
    "runnerId" in value &&
    typeof value.runnerId === "string" &&
    "runnerName" in value &&
    typeof value.runnerName === "string" &&
    "namespace" in value &&
    typeof value.namespace === "string" &&
    "attempt" in value &&
    typeof value.attempt === "number" &&
    "source" in value &&
    RUN_SOURCES.some((source) => source === value.source) &&
    "mode" in value &&
    EXECUTION_MODES.some((mode) => mode === value.mode) &&
    "startedAt" in value &&
    typeof value.startedAt === "number" &&
    "deadline" in value &&
    (value.deadline === null || typeof value.deadline === "number") &&
    "file" in value &&
    typeof value.file === "string" &&
    "closeTimeout" in value &&
    typeof value.closeTimeout === "number" &&
    "forwardLogs" in value &&
    typeof value.forwardLogs === "boolean" &&
    (!("captureConsole" in value) ||
      value.captureConsole === undefined ||
      typeof value.captureConsole === "boolean") &&
    (!("kind" in value) ||
      value.kind === undefined ||
      value.kind === "run" ||
      value.kind === "job") &&
    (!("collationChecked" in value) ||
      value.collationChecked === undefined ||
      isStringList(value.collationChecked)) &&
    (!("driverConfig" in value) ||
      value.driverConfig === undefined ||
      (typeof value.driverConfig === "object" &&
        value.driverConfig !== null)) &&
    (!("job" in value) ||
      value.job === undefined ||
      (typeof value.job === "object" &&
        value.job !== null &&
        "id" in value.job &&
        typeof value.job.id === "string"))
  );
}

/**
 * Reads a message from the parent: `undefined` for one of no shape the
 * parent sends (an unknown `t`, a field of the wrong type). A `message`'s
 * `data` is passed on as it came: the handler's or the job channel's.
 */
export function readParentToChild(value: unknown): ParentToChild | undefined {
  if (
    typeof value !== "object" ||
    value === null ||
    !("t" in value) ||
    !("runId" in value) ||
    typeof value.runId !== "string"
  ) {
    return undefined;
  }
  const { runId } = value;
  switch (value.t) {
    case "start":
      return "ctx" in value && isSerializableContext(value.ctx)
        ? { t: "start", runId, ctx: value.ctx }
        : undefined;
    case "message":
      return {
        t: "message",
        runId,
        data: "data" in value ? value.data : undefined,
      };
    case "close": {
      const reason =
        "reason" in value
          ? CLOSE_REASONS.find((each) => each === value.reason)
          : undefined;
      return reason === undefined ? undefined : { t: "close", runId, reason };
    }
    default:
      return undefined;
  }
}

/**
 * Reads a message from the child: `undefined` for one of no shape the child
 * sends. A `message`'s `data` and a `done`'s `result` are passed on as they
 * came; a `log`'s fields are checked as an object.
 */
export function readChildToParent(value: unknown): ChildToParent | undefined {
  if (typeof value !== "object" || value === null || !("t" in value)) {
    return undefined;
  }
  if (value.t === "ready") {
    return "pid" in value &&
      typeof value.pid === "number" &&
      "protocol" in value &&
      typeof value.protocol === "number"
      ? { t: "ready", pid: value.pid, protocol: value.protocol }
      : undefined;
  }
  if (!("runId" in value) || typeof value.runId !== "string") {
    return undefined;
  }
  const { runId } = value;
  switch (value.t) {
    case "started":
      return { t: "started", runId };
    case "progress": {
      const progress =
        "value" in value ? readProgressValue(value.value) : undefined;
      return progress === undefined
        ? undefined
        : { t: "progress", runId, value: progress };
    }
    case "message":
      return {
        t: "message",
        runId,
        data: "data" in value ? value.data : undefined,
      };
    case "log": {
      const level =
        "level" in value
          ? LOG_LEVELS.find((each) => each === value.level)
          : undefined;
      const fields =
        "fields" in value ? readLogFieldsValue(value.fields) : undefined;
      return level !== undefined &&
        "message" in value &&
        typeof value.message === "string" &&
        fields !== undefined
        ? { t: "log", runId, level, message: value.message, fields }
        : undefined;
    }
    case "output":
      return "stream" in value &&
        (value.stream === "stdout" || value.stream === "stderr") &&
        "chunk" in value &&
        typeof value.chunk === "string"
        ? { t: "output", runId, stream: value.stream, chunk: value.chunk }
        : undefined;
    case "done":
      return {
        t: "done",
        runId,
        result: "result" in value ? value.result : undefined,
      };
    case "error":
      return "error" in value && isSerializedError(value.error)
        ? { t: "error", runId, error: value.error }
        : undefined;
    default:
      return undefined;
  }
}

/**
 * Whether a value is JSON as it stands: a string, a finite number, a
 * boolean, `null`, or an array or plain object of them, every member checked
 * in place (nothing is copied). An object of any other class (a `Date`, a
 * `Map`) is not, and neither is a structure that contains itself. Kept here
 * rather than shared, so the child's module graph stays as small as it is.
 */
export function isJsonTree(value: unknown): value is JsonValue {
  return isJsonTreeWithin(value, new Set());
}

/** {@link isJsonTree} below `ancestors`, the objects that contain `value`. */
function isJsonTreeWithin(
  value: unknown,
  ancestors: Set<object>,
): value is JsonValue {
  switch (typeof value) {
    case "string":
    case "boolean":
      return true;
    case "number":
      return Number.isFinite(value);
    case "object": {
      if (value === null) {
        return true;
      }
      if (ancestors.has(value)) {
        return false;
      }
      // An array, a plain object, or one made with `Object.create(null)`.
      const container =
        Array.isArray(value) ||
        !(value instanceof Object) ||
        value.constructor === Object;
      if (!container) {
        return false;
      }
      ancestors.add(value);
      const members = Array.isArray(value) ? value : Object.values(value);
      const json = members.every((member) =>
        isJsonTreeWithin(member, ancestors),
      );
      ancestors.delete(value);
      return json;
    }
    default:
      return false;
  }
}

/** Whether a value is a JSON object: a plain object of JSON members. */
export function isJsonTreeObject(value: unknown): value is JsonObject {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    isJsonTree(value)
  );
}

/**
 * A progress value off the wire: a number, or a plain object of JSON
 * members, as `RunProgress` declares it; anything else `undefined`. An object
 * a worker thread posted with members that are not JSON (a `Date`) is read
 * as JSON would carry it, as a child process's is: the `Date` as its string.
 */
function readProgressValue(value: unknown): RunProgress | undefined {
  if (typeof value === "number") {
    return value;
  }
  if (isJsonTreeObject(value)) {
    return value;
  }
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  try {
    const copy = parseJson(JSON.stringify(value));
    return isJsonTreeObject(copy) ? copy : undefined;
  } catch {
    // A cycle or a BigInt: no JSON form, so no progress.
    return undefined;
  }
}

/**
 * A log line's fields off the wire: an object's own members, each as it
 * came (any value is one a logger can write); anything but an object
 * `undefined`.
 */
function readLogFieldsValue(value: unknown): LogFields | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const fields: LogFields = {};
  for (const [key, each] of Object.entries(value)) {
    fields[key] = readContextValue(each);
  }
  return fields;
}
