/**
 * The package's error types.
 *
 * Every one carries a stable `code`, so a caller can branch on the failure
 * without matching message text — and so an error still identifies itself
 * after crossing a process boundary, where the class is gone and only the
 * serialised `name`/`code` survive (see `serializeError` in @bunnery/common).
 *
 * Each class that fills in part of `context` itself declares that part, so
 * `error.context.ms` on a {@link JobTimeoutError} is a `number` rather than
 * `unknown`. The rest of `context` is whatever the throwing site added, and
 * stays open.
 *
 * The error's own fields are spread *after* the caller's detail, so they win:
 * a caller — typed or not — can add to `context` but never replace what the
 * declared type promises.
 */
// The browser-safe subpath, not the package root: `./remote` is a
// browser-safe entry of this package and reaches this module, so nothing here
// may pull in @bunnery/common's server types.
import type { ValidationIssue } from "@bunnery/common/contract";
import type { LogValue } from "@bunnery/common/lib/logging";

/**
 * Extra detail a caller adds to an error's `context`: open, but never one of
 * the `TReserved` fields the error sets itself. At runtime the error's own
 * value wins regardless; the type makes the mistake visible where it is made.
 * Each value is anything a logger can write (@bunnery/common's `LogValue`).
 */
export type ErrorContext<TReserved extends string = never> = Record<
  string,
  LogValue
> & { [Key in TReserved]?: never };

/**
 * Reads a value from outside the program (an option as given, a field of a
 * message) into an error's `context` as it is: every value is one of
 * {@link LogValue}'s members, so this narrows and keeps it.
 */
export function readContextValue(value: unknown): LogValue {
  switch (typeof value) {
    case "string":
    case "number":
    case "boolean":
    case "bigint":
    case "symbol":
    case "undefined":
    case "object":
    case "function":
      return value;
  }
}

/**
 * Reads another package's error details (an object of values from outside
 * the program) into an error's `context`, each member as it is.
 */
export function readContext<TValue>(
  details: Readonly<Record<string, TValue>> | undefined,
): ErrorContext | undefined {
  if (details === undefined) return undefined;
  const context: ErrorContext = {};
  for (const [key, value] of Object.entries(details)) {
    context[key] = readContextValue(value);
  }
  return context;
}

/** Base class: everything thrown by this package is one of these. */
export class JobsError extends Error {
  /** Stable identifier for the failure, e.g. `"LOCK_LOST"`. */
  readonly code: string;
  /** Extra detail about the failure, safe to log. */
  readonly context?: ErrorContext;

  constructor(
    /** The human-readable description. */
    message: string,
    /** Stable identifier for the failure, e.g. `"LOCK_LOST"`. */
    code: string,
    /** Extra detail about the failure, safe to log. */
    context?: ErrorContext,
    /** Standard error options: `cause` is the error behind this one, if any. */
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
    this.context = context;
  }
}

/** A driver operation failed. Wraps the backend's own error as `cause`. */
export class DriverError extends JobsError {
  /** The driver that failed, e.g. `"redis"`. */
  readonly driver: string;
  /** The contract method that failed, e.g. `"claimJob"`. */
  readonly operation: string;

  constructor(
    /** The driver that failed, e.g. `"redis"`. */
    driver: string,
    /** The contract method that failed, e.g. `"claimJob"`. */
    operation: string,
    /** The backend's own error: what a client library threw, read with `readError()` (a thrown non-Error arrives wrapped, the original as its `cause`). */
    cause: Error | undefined,
    /** Extra detail about the failure, safe to log. */
    context?: ErrorContext,
  ) {
    super(
      `${driver} driver failed during ${operation}`,
      "DRIVER_ERROR",
      context,
      { cause },
    );
    this.driver = driver;
    this.operation = operation;
  }
}

/** A lock is held elsewhere, so the caller may not proceed. */
export class LockUnavailableError extends JobsError {
  /** The lock's key, plus any detail the throwing site added. */
  declare readonly context: { key: string } & ErrorContext;

  constructor(
    /** The lock's key. */
    key: string,
    /** Extra detail, safe to log. May not set `key`. */
    context?: ErrorContext<"key">,
  ) {
    super(`Lock ${key} is held elsewhere`, "LOCK_UNAVAILABLE", {
      ...context,
      key,
    });
  }
}

/**
 * A lock was lost mid-work: it expired, or another holder took it. The work
 * has to stop — whatever it was protecting is no longer exclusively ours.
 */
export class LockLostError extends JobsError {
  /** The lock's key, plus any detail the throwing site added. */
  declare readonly context: { key: string } & ErrorContext;

  constructor(
    /** The lock's key. */
    key: string,
    /** Extra detail, safe to log. May not set `key`. */
    context?: ErrorContext<"key">,
  ) {
    super(`Lock ${key} was lost`, "LOCK_LOST", { ...context, key });
  }
}

/** A run or a job attempt outlived its timeout. */
export class JobTimeoutError extends JobsError {
  /** The budget that elapsed, in milliseconds. */
  readonly ms: number;
  /** The budget, plus any detail the throwing site added. */
  declare readonly context: { ms: number } & ErrorContext;

  constructor(
    /** The budget that elapsed, in milliseconds. */
    ms: number,
    /** Extra detail, safe to log. May not set `ms`. */
    context?: ErrorContext<"ms">,
  ) {
    super(`Timed out after ${ms}ms`, "JOB_TIMEOUT", { ...context, ms });
    this.ms = ms;
  }
}

/**
 * Thrown by a handler to say "this will never succeed" — the job goes
 * straight to the dead set with no further attempts.
 */
export class UnrecoverableJobError extends JobsError {
  constructor(
    /** Why the job can never succeed. */
    message: string,
    /** Extra detail, safe to log. */
    context?: ErrorContext,
    /** Standard error options: `cause` is the error that decided it, if any. */
    options?: ErrorOptions,
  ) {
    super(message, "UNRECOVERABLE_JOB", context, options);
  }
}

/**
 * A job's data, or its handler's result, did not pass the schema its
 * definition, queue or worker declares (`schema: { data, result }`).
 *
 * Thrown by an add (`add`, `addBulk`, `now`, a builder's `start()`, a repeat
 * series' creation, a debounce) or an update (`queue.update`,
 * `job.updateData`, `job.update`) before anything is written; and, for a
 * result under `resultValidation: "error"`, by the worker before it records
 * the completion, so the attempt fails and may be retried. Never carries the
 * value: only the issues, whose messages @bunnery/common's runner has scrubbed of
 * anything quoting it.
 */
export class JobDataValidationError extends JobsError {
  /** Every issue, value-free; `target` is `"data"` or `"result"`. */
  readonly issues: readonly ValidationIssue[];
  /** What failed: the job's `"data"` or its handler's `"result"`. */
  readonly target: "data" | "result";
  /** The job name, the queue, what failed and the issues, plus any added detail. */
  declare readonly context: {
    name: string;
    queue: string;
    target: "data" | "result";
    issues: { target: string; path: string; message: string }[];
  } & ErrorContext;

  constructor(
    /** The job's name. */
    name: string,
    /** The queue it was being added to, or ran on. */
    queue: string,
    /** What failed: `"data"` or `"result"`. */
    target: "data" | "result",
    /** The issues the schema reported, already free of received values. */
    issues: readonly ValidationIssue[],
    /** Extra detail, safe to log (a job id, a bulk entry's index). */
    context?: ErrorContext<"name" | "queue" | "target" | "issues">,
  ) {
    const summary = issues
      .map(
        (issue) =>
          `${issue.path === "" ? target : `${target}.${issue.path}`}: ${issue.message}`,
      )
      .join("; ");
    super(
      `Job "${name}" ${target} on queue "${queue}" did not pass its schema: ${summary}`,
      "JOB_DATA_VALIDATION",
      {
        ...context,
        name,
        queue,
        target,
        issues: issues.map((issue) => ({
          target: issue.target,
          path: issue.path,
          message: issue.message,
        })),
      },
    );
    this.issues = issues;
    this.target = target;
  }
}

/** A child process exited without reporting a result. */
export class ChildExitError extends JobsError {
  /** The child's exit code, when it exited normally. */
  readonly exitCode: number | null;
  /** The signal that killed the child, when one did. */
  readonly signalCode: string | null;
  /** The exit code and signal, plus any detail the throwing site added. */
  declare readonly context: {
    exitCode: number | null;
    signalCode: string | null;
  } & ErrorContext;

  constructor(
    /** The child's exit code, or `null` when a signal ended it. */
    exitCode: number | null,
    /** The signal that killed the child, or `null`. */
    signalCode: string | null,
    /** Extra detail, safe to log. May not set `exitCode` or `signalCode`. */
    context?: ErrorContext<"exitCode" | "signalCode">,
  ) {
    super(
      `Child exited (code ${exitCode ?? "null"}, signal ${signalCode ?? "null"}) before reporting a result`,
      "CHILD_EXIT",
      { ...context, exitCode, signalCode },
    );
    this.exitCode = exitCode;
    this.signalCode = signalCode;
  }
}

/**
 * A child wrote more to its piped `stdout` and `stderr` than its `maxBuffer`
 * allows: killed for it, or — when the excess was read only after the child
 * had exited on its own — failed for it all the same.
 */
export class OutputLimitError extends JobsError {
  /**
   * The limit, how much the child had written when it was crossed, and
   * whether it was still running to be killed.
   */
  declare readonly context: {
    maxBuffer: number;
    bytes: number;
    killed: boolean;
  } & ErrorContext;

  constructor(
    /** The limit, in bytes. */
    maxBuffer: number,
    /** The bytes the child had written, counting the chunk that crossed it. */
    bytes: number,
    /**
     * Whether the child was still running, and so was killed. `false` when
     * its pipe was read past the limit only after it had exited.
     */
    killed: boolean,
    /** Extra detail, safe to log. May not set `maxBuffer`, `bytes` or `killed`. */
    context?: ErrorContext<"maxBuffer" | "bytes" | "killed">,
  ) {
    super(
      `Child wrote ${bytes} bytes of output, over its maxBuffer of ${maxBuffer}, ${killed ? "and was killed" : "before it exited"}`,
      "OUTPUT_LIMIT",
      { ...context, maxBuffer, bytes, killed },
    );
  }
}

/**
 * Why a parent in a flow was buried: one of its children failed for good, and
 * was not marked `ignoreFailure`. Names the child, and carries its message.
 */
export class ChildFailedError extends JobsError {
  /** The child that failed, as `queue:id`. */
  readonly child: string;
  /** The child as `queue:id` and its failure message, plus any added detail. */
  declare readonly context: { child: string; cause: string } & ErrorContext;

  constructor(
    /** The child that failed: its queue, in the parent's namespace, and id. */
    child: { queue: string; id: string },
    /**
     * Why the child failed — its own reason, or for a child that was itself a
     * buried parent, the `ChildFailedError` that buried it. Only the message is
     * carried, into this error's message and `context.cause`.
     */
    cause: { name?: string; message: string },
    /** Extra detail to record beside `child` and `cause`, safe to log. May not set either. */
    context?: ErrorContext<"child" | "cause">,
  ) {
    super(
      `Child ${child.queue}:${child.id} failed: ${cause.message}`,
      "CHILD_FAILED",
      { ...context, child: `${child.queue}:${child.id}`, cause: cause.message },
    );
    this.child = `${child.queue}:${child.id}`;
  }
}

/**
 * A run was stopped on request — `kill()`, a stopping runner, a lost lock —
 * rather than failing on its own.
 *
 * Distinct from {@link ChildExitError}, which means a child ended without
 * reporting anything. A run asked to stop may well have unwound cleanly and
 * exited, and describing that as a child that "exited before reporting a
 * result" sent people looking for a crash that never happened.
 */
export class RunKilledError extends JobsError {
  /** Why it was stopped, as the caller gave it. */
  readonly reason: string;
  /** The reason, plus any detail the throwing site added. */
  declare readonly context: { reason: string } & ErrorContext;

  constructor(
    /** Why it was stopped. */
    reason: string,
    /** Extra detail, safe to log. May not set `reason`. */
    context?: ErrorContext<"reason">,
  ) {
    super(`Run was killed: ${reason}`, "RUN_KILLED", { ...context, reason });
    this.reason = reason;
  }
}

/** A runner's file has no usable default export. */
export class InvalidHandlerError extends JobsError {
  /** The handler file. */
  declare readonly context: { file: string };

  constructor(
    /** The handler file. */
    file: string,
    /** What is wrong with its export. */
    detail: string,
  ) {
    super(
      `${file} does not default-export a handler function: ${detail}`,
      "INVALID_HANDLER",
      { file },
    );
  }
}

/** A runner was triggered after it stopped. */
export class RunnerStoppedError extends JobsError {
  /** The runner's id. */
  declare readonly context: { id: string };

  constructor(
    /** The runner's id. */
    id: string,
  ) {
    super(`Runner ${id} is stopped`, "RUNNER_STOPPED", { id });
  }
}

/**
 * No runner by that id is registered in this process or known to the backend
 * in this namespace — raised by `BunRunnerManager.controller()` and by a
 * {@link RunnerController} whose runner has since been purged.
 */
export class RunnerNotFoundError extends JobsError {
  /** The runner id that was asked for, and the namespace it was looked up in. */
  declare readonly context: { id: string; namespace: string } & ErrorContext;

  constructor(
    /** The runner id that was asked for. */
    id: string,
    /** The namespace it was looked up in. */
    namespace: string,
    /** Extra detail, safe to log. May not set `id` or `namespace`. */
    context?: ErrorContext<"id" | "namespace">,
  ) {
    super(
      `No runner "${id}" is known in namespace "${namespace}"`,
      "RUNNER_NOT_FOUND",
      { ...context, id, namespace },
    );
  }
}

/** A queue was used after `close()`. */
export class QueueClosedError extends JobsError {
  /** The queue's name. */
  declare readonly context: { queue: string };

  constructor(
    /** The queue's name. */
    queue: string,
  ) {
    super(`Queue ${queue} is closed`, "QUEUE_CLOSED", { queue });
  }
}

/** A worker was used after `close()`. */
export class WorkerClosedError extends JobsError {
  /** The worker's id. */
  declare readonly context: { id: string };

  constructor(
    /** The worker's id. */
    id: string,
  ) {
    super(`Worker ${id} is closed`, "WORKER_CLOSED", { id });
  }
}

/**
 * A `BunJobs` context was asked to build something after its `close()` had
 * reached that kind of thing: a queue, worker, runner, notifier or summon
 * controller it would never close.
 */
export class JobsClosedError extends JobsError {
  /** The context's namespace, and the method that was refused. */
  declare readonly context: { namespace: string; method: string };

  constructor(
    /** The context's namespace. */
    namespace: string,
    /** The method that was refused, as `"queue()"`. */
    method: string,
  ) {
    super(
      `Jobs context "${namespace}" is closed: ${method} builds nothing after close()`,
      "JOBS_CLOSED",
      { namespace, method },
    );
  }
}

/** A value could not cross a boundary as JSON. */
export class SerializationError extends JobsError {
  /** What could not be serialised, e.g. `"job.data"`. */
  declare readonly context: { what: string };

  constructor(
    /** What could not be serialised, e.g. `"job.data"`. */
    what: string,
    /** What `JSON.stringify` threw, read with `readError()`. */
    cause?: Error,
  ) {
    super(
      `${what} is not JSON-serialisable`,
      "SERIALIZATION",
      { what },
      {
        cause,
      },
    );
  }
}

/** An option is missing, malformed or contradictory. */
export class ConfigError extends JobsError {
  constructor(
    /** What is wrong, and ideally how to fix it. */
    message: string,
    /** The offending values, safe to log. */
    context?: ErrorContext,
    /** The stable code. Defaults to `"CONFIG"`; a subclass with a failure worth branching on names its own. */
    code = "CONFIG",
  ) {
    super(message, code, context);
  }
}

/**
 * A repeat series has nothing left to schedule: its `limit` is reached, or its
 * `endAt` has passed. The series is stored, finished, before this is thrown.
 *
 * A {@link ConfigError}, so a caller that already catches one keeps working,
 * with a code of its own, `"REPEAT_EXHAUSTED"`: a caller re-adding a series at
 * every start (a restart after the last occurrence) can tell a finished series
 * from a bad option without matching the message.
 */
export class RepeatExhaustedError extends ConfigError {
  /** The series' key, plus any detail the throwing site added. */
  declare readonly context: { key: string } & ErrorContext;

  constructor(
    /** The series' key. */
    key: string,
    /** Extra detail, safe to log. May not set `key`. */
    context?: ErrorContext<"key">,
  ) {
    super(
      `The repeat "${key}" has no occurrences left to schedule`,
      { ...context, key },
      "REPEAT_EXHAUSTED",
    );
  }
}

/**
 * A `container` target cannot run here, found at `worker.run()` before any job
 * is claimed: the engine did not answer, the requested runtime is not listed,
 * the image is missing and may not be pulled, or a probe container with the
 * target's exact flags did not run. `context.step` names which, and
 * `context.stderr` carries what the engine said.
 *
 * A {@link ConfigError}, with its `"CONFIG"` code: the fix is to the host or
 * the target, never a retry. There is no fallback — a worker that cannot
 * isolate its jobs as configured does not run them some other way.
 */
export class IsolationUnavailableError extends ConfigError {
  /** The step that failed and the engine's own words, plus any added detail. */
  declare readonly context: {
    step: "engine" | "runtime" | "image" | "network" | "probe";
    stderr: string;
  } & ErrorContext;

  constructor(
    /** The step that failed: `"engine"`, `"runtime"`, `"image"`, `"network"` or `"probe"`. */
    step: "engine" | "runtime" | "image" | "network" | "probe",
    /** What failed, in a sentence, without the engine's output. */
    problem: string,
    /** What the engine wrote to stderr, trimmed; `""` when it wrote nothing. */
    stderr: string,
    /** Extra detail, safe to log. May not set `step` or `stderr`. */
    context?: ErrorContext<"step" | "stderr">,
  ) {
    super(
      `Container isolation is unavailable (${step}): ${problem}${stderr ? `: ${stderr}` : ""}`,
      { ...context, step, stderr },
    );
  }
}

/**
 * A driver was asked for something it does not implement, e.g. listing jobs
 * on a backend with no way to enumerate them.
 *
 * A {@link ConfigError}, and it keeps the `"CONFIG"` code, so a caller that
 * already branches on either keeps working: choosing that driver for that
 * call is the configuration mistake.
 */
export class NotSupportedError extends ConfigError {
  /** The driver and the method it lacks, plus any detail the throwing site added. */
  declare readonly context: { driver: string; method: string } & ErrorContext;

  constructor(
    /** The driver's type, e.g. `"memory"`. */
    driver: string,
    /** The method it does not support, without parentheses, e.g. `"getJobs"`. */
    method: string,
    /** Extra detail, safe to log. May not set `driver` or `method`. */
    context?: ErrorContext<"driver" | "method">,
  ) {
    super(`The "${driver}" driver does not support ${method}()`, {
      ...context,
      driver,
      method,
    });
  }
}

/** A bounded queue (of triggers, or of jobs) is full. */
export class QueueFullError extends JobsError {
  /** What is full, and its cap. */
  declare readonly context: { what: string; max: number };

  constructor(
    /** What is full, e.g. `"trigger queue"`. */
    what: string,
    /** Its cap. */
    max: number,
  ) {
    super(`${what} is full (max ${max})`, "QUEUE_FULL", { what, max });
  }
}

/**
 * A message between processes did not have the shape its protocol promises —
 * for example a job-channel reply with no value, or one of the wrong type.
 *
 * It means the two sides disagree (a rolling upgrade, a bug), never that the
 * operation itself failed, so it is raised rather than papered over with a
 * made-up answer.
 */
export class ProtocolError extends JobsError {
  /** What was being exchanged and what was wrong with it, plus any added detail. */
  declare readonly context: {
    operation: string;
    problem: string;
  } & ErrorContext;

  constructor(
    /** The exchange that went wrong, e.g. `job channel "log"`. */
    operation: string,
    /** What was wrong with the message. */
    problem: string,
    /** Extra detail, safe to log. May not set `operation` or `problem`. */
    context?: ErrorContext<"operation" | "problem">,
  ) {
    super(`Protocol error in ${operation}: ${problem}`, "PROTOCOL", {
      ...context,
      operation,
      problem,
    });
  }
}

/**
 * A remote-worker message is larger than its receiver accepts: an envelope
 * above the remote's `maxBodyBytes`, refused before any of it is acted on.
 *
 * Its `code` is the protocol's problem code, `TOO_LARGE`, so the error and the
 * HTTP 413 problem that carries it are one string. Not retryable: the same
 * bytes are just as large on the next attempt, so it is reported at the first
 * one, naming the size and the cap.
 */
export class RemoteMessageTooLargeError extends JobsError {
  /** The message's size in bytes, or `null` when reading stopped at the cap before the end. */
  readonly bytes: number | null;
  /** The cap it exceeded, in bytes. */
  readonly max: number;
  /** The size and the cap, plus any detail the throwing site added. */
  declare readonly context: {
    bytes: number | null;
    max: number;
  } & ErrorContext;

  constructor(
    /** The message's size in bytes, or `null` when only "more than `max`" is known. */
    bytes: number | null,
    /** The cap, in bytes. */
    max: number,
    /** Extra detail, safe to log. May not set `bytes` or `max`. */
    context?: ErrorContext<"bytes" | "max">,
  ) {
    super(
      bytes === null
        ? `The message is larger than the ${max}-byte limit`
        : `The message is ${bytes} bytes, above the ${max}-byte limit`,
      "TOO_LARGE",
      { ...context, bytes, max },
    );
    this.bytes = bytes;
    this.max = max;
  }
}

/**
 * No handler for a job's name where the job was sent: a remote executor that
 * does not run that name, or a processor file whose `defineProcessors` table
 * lacks it.
 *
 * An {@link UnrecoverableJobError}, so the job goes to the dead set at once:
 * the same name finds no handler on the next attempt either. The worker
 * recognises it by name as well as by class, so one rebuilt from a wire
 * format or another process still ends the job's retries.
 */
export class HandlerNotFoundError extends UnrecoverableJobError {
  /** The job's name that has no handler. */
  readonly jobName: string;

  constructor(
    /** The job's name. */
    jobName: string,
    /** Why there is none, as a sentence. */
    message: string,
    /** Extra detail, safe to log. */
    context?: ErrorContext,
  ) {
    super(message, { ...context, name: jobName });
    this.jobName = jobName;
  }
}

/**
 * A remote executor could not be used for an attempt: it could not be
 * reached, it kept answering with a server error, or what it answered could
 * not be trusted (a missing or wrong signature, a malformed message).
 *
 * Thrown by an `"endpoint"` target when an attempt's transport tries are used
 * up while the endpoint is not refused outright. It is an ordinary, retryable
 * failure: the job is retried per its `attempts` and `backoff`. A refusal that
 * no retry can fix (a wrong key, a missing route, an unsupported protocol)
 * does not fail the attempt at all: the target stops sending and the attempt
 * waits, its lease renewed, until the endpoint answers again.
 */
export class RemoteEndpointError extends JobsError {
  /** The HTTP status of the last answer, or `null` when none arrived (a connect error, a timeout). */
  readonly status: number | null;
  /** The protocol's problem code of the last answer, when it carried one, e.g. `"BUSY"`. */
  readonly problem: string | undefined;
  /** What went wrong, plus the endpoint's origin and any detail the throwing site added. */
  declare readonly context: {
    status: number | null;
    problem?: string;
  } & ErrorContext;

  constructor(
    /** What went wrong, as a sentence. */
    message: string,
    /** The last answer's status and problem code. */
    answer: { status: number | null; problem?: string },
    /** Extra detail, safe to log. May not set `status` or `problem`. */
    context?: ErrorContext<"status" | "problem">,
    /** Standard error options: `cause` is the last transport error, if any. */
    options?: ErrorOptions,
  ) {
    super(
      message,
      "REMOTE_ENDPOINT",
      {
        ...context,
        status: answer.status,
        ...(answer.problem === undefined ? {} : { problem: answer.problem }),
      },
      options,
    );
    this.status = answer.status;
    this.problem = answer.problem;
  }
}

/**
 * A remote executor lost an attempt it had started: it confirmed the attempt
 * was running, and later had no record of it (an executor restarted mid-run,
 * say), or its streamed answer was cut and it then answered neither the
 * re-attach nor the status question within one keepalive interval (a stopped
 * or hung process). The work may have been partly done.
 *
 * It is an ordinary, retryable failure that counts as one of the job's
 * attempts, as a crashed child process's attempt does: the job is retried per
 * its `attempts` and `backoff`, with a new claim, so the lost run can no
 * longer settle it. An attempt the executor never confirmed is not lost: it
 * is sent again inside the same attempt.
 */
export class RemoteAttemptLostError extends JobsError {
  /** The job's id, its attempt and the executor's origin, plus any detail the throwing site added. */
  declare readonly context: {
    endpoint: string;
    job: string;
    attempt: number;
  } & ErrorContext;

  constructor(
    /** What happened, as a sentence. */
    message: string,
    /** The executor's origin, the job's id and the attempt that was lost. */
    lost: { endpoint: string; job: string; attempt: number },
    /** Extra detail, safe to log. May not set `endpoint`, `job` or `attempt`. */
    context?: ErrorContext<"endpoint" | "job" | "attempt">,
  ) {
    super(message, "REMOTE_ATTEMPT_LOST", { ...context, ...lost });
  }
}

/**
 * Reads a thrown value's `code` (`"ENOENT"`, a backend's error code): the
 * string under `code` when it has one, otherwise `undefined`.
 */
export function readErrorCode(error: unknown): string | undefined {
  return typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : undefined;
}
