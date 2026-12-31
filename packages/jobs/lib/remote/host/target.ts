/**
 * `remoteExecutorTarget()`: a remote executor's jobs run in a worker target —
 * a fresh container per attempt, above all — instead of in the executor's own
 * process.
 *
 * Bun-only (the targets spawn processes and drive a container engine), so it
 * lives outside the browser-safe graph of `./remote`: the executor takes the
 * value this builds through its `target` option and never imports this file,
 * and the bundle-safety test holds it to that. It is exported from the
 * package root.
 *
 * The executor still owns the protocol: the signature, the idempotency store,
 * the slots, the attempt's time and its cancel. Each attempt here hands the
 * job to the same executor a `BunQueueWorker` uses for that target
 * (`FileTargetExecutor`), over a `Job` and a record built from the
 * `RemoteJob`: its log and progress travel back in the outcome, and its lock
 * is the gateway's, which renews it for the whole call.
 */

import type { JobRecord } from "../../drivers/index";
import type { ProcessorContext } from "../../queue/types";
import type {
  ChildProcessTarget,
  ContainerTarget,
  DetachedTargetAttempt,
  WorkerTargetCloseOptions,
  WorkerThreadTarget,
} from "../../queue/workerTarget";
import type { Logger, LoggerLike } from "../../shared/logger";
import type {
  RemoteContext,
  RemoteExecutorTarget,
  RemoteJob,
} from "../executor/types";
import { DEFAULT_JOB_OPTIONS } from "../../queue/options";
import {
  FileTargetExecutor,
  resolveWorkerTarget,
} from "../../queue/workerTarget";
import { ConfigError, readContextValue } from "../../shared/errors";
import { resolveLogger } from "../../shared/logger";
import { REMOTE_CANARY_JOB } from "../executor/canary";
import type { JsonValue } from "@bunnery/contract";

/** Options for {@link remoteExecutorTarget}. */
export interface RemoteExecutorTargetOptions {
  /**
   * Where each attempt runs: a `ContainerTarget` (`{ kind: "container",
   * image, … }`, a fresh container per attempt, the one that keeps a hostile
   * job away from the executor), `"child-process"` or `"worker-thread"`, with
   * the same settings a `BunQueueWorker`'s `target` takes. `"in-process"` and
   * a target factory are refused: an executor's `handlers` already run in its
   * own process.
   */
  target:
    | ContainerTarget
    | "child-process"
    | ChildProcessTarget
    | "worker-thread"
    | WorkerThreadTarget;
  /**
   * The processor file every attempt runs: its default export is a
   * `(job, ctx)` processor, usually `defineProcessors([...])`, which
   * dispatches on the job's name. A path (resolved from the current
   * directory) or a `file:` URL. A function is refused: it cannot be sent
   * into a container or another process.
   *
   * May be left out for a container target that names its `processor` (the
   * path inside the image).
   */
  processor?: string | URL;
  /**
   * The job names this target runs, advertised in the handshake. Defaults to
   * `["*"]`, every name: a processor file built with `defineProcessors`
   * fails a name it does not define with an `UnrecoverableJobError`. List
   * the names to have the gateway route only those here, and every other
   * name answered `handler-not-found` without starting anything.
   */
  names?: readonly string[];
  /**
   * Where the target reports what it could not do (a container that outlived
   * a close, a run still being written to the log) and the logger each
   * processor's `ctx.logger` forwards to. Defaults to a console logger.
   */
  logger?: LoggerLike;
}

/**
 * What {@link remoteExecutorTarget} builds: a `RemoteExecutorTarget` for
 * `createRemoteExecutor({ target })`, plus its lifecycle, which the executor
 * (a fetch handler) does not have.
 */
export interface RemoteExecutorFileTarget extends RemoteExecutorTarget {
  /**
   * This target's own id, random per call: the `bun-jobs.worker-key` and
   * `bun-jobs.worker-id` labels of its containers, and the processor's
   * `ctx.workerId`.
   */
  readonly id: string;
  /** The target's kind: `"container"`, `"child-process"` or `"worker-thread"`. */
  readonly kind: "container" | "child-process" | "worker-thread";
  /** The processor file each attempt runs; for a container, its path inside the image. */
  readonly file: string;
  /**
   * The start-up checks: for a container, that no mount holds a socket, the
   * engine answers, the runtime is listed, the image is present (or pulled)
   * and a probe container with the exact flags runs. Throws
   * `IsolationUnavailableError` when one fails. Nothing for the other kinds.
   *
   * The first attempt runs them when nothing has, and fails with that error
   * if they do; await this before serving to fail at start-up instead. Once
   * they pass they are not repeated; a failure is retried by the next call.
   */
  prepare: () => Promise<void>;
  /**
   * Stops every attempt still running and refuses new ones: they fail as
   * retryable, so the gateway retries them while attempts remain.
   * Gracefully, a run is asked to stop
   * and killed after 4 s; with `{ force: true }` at once. Call it when the
   * server stops: the executor has no lifecycle of its own to call it from.
   */
  close: (options?: WorkerTargetCloseOptions) => Promise<void>;
}

/** The namespace and queue the start-up probe's container is labelled with. */
const PROBE_SCOPE = { namespace: "bun-jobs", queue: "remote-executor" };

/** A fence's parts, `<lockToken>:<claimedAt>`; the whole fence and now when it has another shape. */
function fenceParts(fence: string): { lockToken: string; claimedAt: number } {
  const colon = fence.lastIndexOf(":");
  const at = Number(fence.slice(colon + 1));
  return colon > 0 && Number.isSafeInteger(at) && at > 0
    ? { lockToken: fence.slice(0, colon), claimedAt: at }
    : { lockToken: fence, claimedAt: Date.now() };
}

/**
 * The stored record a `BunQueueWorker` would hold for this attempt, rebuilt
 * from what the invoke carried: what crosses into the container. Options the
 * gateway does not send are the defaults; a flow child keeps its parent.
 */
function recordOf(job: RemoteJob<JsonValue>, ctx: RemoteContext): JobRecord {
  const { lockToken, claimedAt } = fenceParts(job.fence);
  return {
    id: job.id,
    name: job.name,
    data: job.data,
    opts: {
      ...DEFAULT_JOB_OPTIONS,
      priority: job.priority,
      attempts: job.maxAttempts,
    },
    state: "active",
    priority: job.priority,
    runAt: job.createdAt,
    createdAt: job.createdAt,
    processedOn: claimedAt,
    finishedOn: null,
    expiresAt: null,
    attemptsMade: job.attemptsMade,
    maxAttempts: job.maxAttempts,
    stalledCount: 0,
    progress: null,
    returnValue: null,
    failedReason: null,
    stacktrace: [],
    lockToken,
    lockExpiresAt: ctx.deadlineAt,
    workerId: ctx.workerId,
    processedBy: null,
    repeatKey: job.repeatKey,
    flow:
      job.parent === null
        ? null
        : {
            parent: { queue: job.parent.queue, id: job.parent.id },
            children: [],
            pending: 0,
            values: {},
            failures: {},
            recorded: false,
          },
  };
}

/** Refuses what an executor cannot answer: it holds no driver, so no flow's children. */
function noChildren(method: string): () => Promise<never> {
  return () =>
    Promise.reject(
      new Error(
        `job.${method}() is not available on a remote executor: the gateway holds the driver`,
      ),
    );
}

/**
 * What the target executor asks of the worker's `Job`, answered from the
 * `RemoteJob`: the log and progress go into the outcome, and a lock
 * extension is the gateway's, which renews the lease for the whole call, so
 * it holds while the attempt has not been stopped.
 */
function jobOf(
  job: RemoteJob<JsonValue>,
  ctx: RemoteContext,
): DetachedTargetAttempt["job"] {
  const view = {
    id: job.id,
    name: job.name,
    data: job.data,
    log: async (line: string) => await job.log(line),
    updateProgress: async (value: Parameters<RemoteJob["updateProgress"]>[0]) =>
      await job.updateProgress(value),
    extendLock: () => Promise.resolve(!ctx.signal.aborted),
    getChildrenValues: noChildren("getChildrenValues"),
    getChildrenFailures: noChildren("getChildrenFailures"),
  };
  // A detached run reaches a `Job` only through these members; it is the
  // only kind this builder accepts.
  return view;
}

/** The names, checked: a non-empty list of non-empty strings, without the canary's. */
function checkNames(names: readonly string[] | undefined): string[] {
  if (names === undefined) {
    return ["*"];
  }
  if (!Array.isArray(names) || names.length === 0) {
    throw new ConfigError(
      "remoteExecutorTarget(): names must be a non-empty list of job names",
    );
  }
  return names.map((name) => {
    if (typeof name !== "string" || name.length === 0) {
      throw new ConfigError(
        "remoteExecutorTarget(): every name must be a non-empty string",
        { name: readContextValue(name) },
      );
    }
    if (name === REMOTE_CANARY_JOB) {
      throw new ConfigError(
        `remoteExecutorTarget(): "${REMOTE_CANARY_JOB}" is reserved for the built-in canary`,
      );
    }
    return name;
  });
}

/**
 * Builds a target for `createRemoteExecutor({ target })` that runs a
 * processor file in a worker target, one fresh run per attempt: in a
 * container (`{ kind: "container", image }`), so a job whose data is hostile
 * meets a disposable sandbox with no network, no host environment and no
 * engine socket rather than the executor; or in a child process or a
 * `Worker`. Bun only.
 *
 * ```ts
 * import { remoteExecutorTarget } from "@bunnery/jobs";
 * import { createRemoteExecutor } from "@bunnery/jobs/remote";
 *
 * const target = remoteExecutorTarget({
 *   target: { kind: "container", image: "registry.example.com/app@sha256:…" },
 *   processor: "/app/jobs/processor.ts",
 * });
 * await target.prepare(); // the engine, the image and a probe, before serving
 * const executor = createRemoteExecutor({ secret, target });
 * ```
 *
 * Throws `ConfigError` for unusable options, before anything starts.
 */
export function remoteExecutorTarget(
  options: RemoteExecutorTargetOptions,
): RemoteExecutorFileTarget {
  if (options === null || typeof options !== "object") {
    throw new ConfigError("remoteExecutorTarget() takes an options object");
  }
  const { target, processor } = options;
  if (target === undefined) {
    throw new ConfigError(
      'remoteExecutorTarget(): target is required: { kind: "container", image }, "child-process" or "worker-thread"',
    );
  }
  if (typeof target === "function") {
    throw new ConfigError(
      "remoteExecutorTarget(): a target factory is not accepted: supply your own { names, run } to createRemoteExecutor() instead",
    );
  }
  // A string, not the union: a caller without types may give any kind.
  const kind: string | undefined =
    typeof target === "string"
      ? target
      : target === null
        ? undefined
        : target.kind;
  if (kind === "in-process") {
    throw new ConfigError(
      'remoteExecutorTarget(): target "in-process" is not accepted: give createRemoteExecutor() handlers to run jobs in its own process',
    );
  }
  if (typeof processor === "function") {
    throw new ConfigError(
      "remoteExecutorTarget(): processor must be a processor file's path or URL: a function cannot be sent to another process or container",
    );
  }
  const namedInImage =
    typeof target === "object" &&
    target !== null &&
    target.kind === "container" &&
    typeof target.processor === "string";
  if (processor === undefined && !namedInImage) {
    throw new ConfigError(
      "remoteExecutorTarget(): processor is required: a processor file's path or URL (a container target may name its path in the image instead)",
    );
  }
  const names = checkNames(options.names);
  // The worker's own validation, so a target is accepted here exactly when a
  // worker would accept it, with the same messages.
  const resolved = resolveWorkerTarget({ target }, processor);
  const local = resolved.local;
  const spec = resolved.container ?? local;
  if (
    spec === undefined ||
    resolved.file === undefined ||
    spec.kind === "in-process"
  ) {
    throw new ConfigError(
      "remoteExecutorTarget(): target must run a processor file off this thread",
    );
  }
  const file = resolved.file;
  const logger: Logger = resolveLogger(options.logger);
  const id = `remote-executor-${crypto.randomUUID()}`;

  /** One executor per queue, so the processor's `job.queue` is its own. */
  const executors = new Map<string, FileTargetExecutor>();
  const executorFor = (scope: {
    namespace: string;
    queue: string;
  }): FileTargetExecutor => {
    const key = JSON.stringify([scope.namespace, scope.queue]);
    let executor = executors.get(key);
    if (executor === undefined) {
      executor = new FileTargetExecutor(spec, file, {
        ...scope,
        workerId: id,
        workerKey: id,
        logger,
      });
      executors.set(key, executor);
    }
    return executor;
  };

  let prepared: Promise<void> | undefined;
  let closed = false;

  const prepare = async (): Promise<void> => {
    prepared ??= executorFor(PROBE_SCOPE).prepare({
      // Its own containers only: the key is this target's, random per call,
      // so the sweep removes nothing another executor started.
      live: () => Promise.resolve(new Set([id])),
      // Its executor only probes, and runs go to one per queue: spares
      // started here would wait, unused, until the target closes.
      spares: false,
    });
    try {
      await prepared;
    } catch (error) {
      prepared = undefined;
      throw error;
    }
  };

  const run = async (job: RemoteJob<JsonValue>, ctx: RemoteContext) => {
    if (closed) {
      throw new Error(`The ${spec.kind} target ${id} is closed`);
    }
    await prepare();
    if (closed) {
      // Closed while the start-up checks ran: a run started now would be one
      // nothing stops.
      throw new Error(`The ${spec.kind} target ${id} is closed`);
    }
    const context: ProcessorContext = {
      signal: ctx.signal,
      logger: logger.child({
        job: job.id,
        name: job.name,
        attempt: ctx.attempt,
      }),
      workerId: id,
      attempt: ctx.attempt,
      heartbeat: ctx.heartbeat,
      log: ctx.log,
    };
    return await executorFor({
      namespace: job.queue.ns,
      queue: job.queue.queue,
    }).runDetached({
      job: jobOf(job, ctx),
      record: recordOf(job, ctx),
      context,
    });
  };

  const close = async (closeOptions?: WorkerTargetCloseOptions) => {
    closed = true;
    await Promise.all(
      [...executors.values()].map(async (executor) => {
        await executor.close(closeOptions);
      }),
    );
  };

  return {
    id,
    kind: spec.kind,
    file,
    names: Object.freeze(names),
    run,
    prepare,
    close,
  };
}
