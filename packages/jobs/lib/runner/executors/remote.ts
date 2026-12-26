import type { SerializedError } from "@bunnery/common";
import type { ExecutionMode, JobRecord } from "../../drivers/index";
import type {
  EndpointAttempt,
  RemoteTarget,
} from "../../queue/endpoint/target";
import type { WorkerTargetInfo } from "../../shared/workers";
import type { Logger } from "../../shared/logger";
import type { RunProgress } from "../types";
import type {
  Executor,
  ExecutorHandle,
  ExecutorStartOptions,
  RunOutcome,
} from "./executor";
import { serializeError } from "@bunnery/common";
import {
  JobTimeoutError,
  RemoteMessageTooLargeError,
  RunKilledError,
} from "../../shared/errors";

/**
 * Runs a remote runner's runs on its executor (`executionMode: "remote"`).
 *
 * The run goes as one invoke of kind `run`: the run's id where a job's id
 * goes, its args as the data and the runner's id as the name, with the
 * runner's name, the run's source and its start time in the invoke's `run`
 * block. Everything the target does for a job (signing, idempotency,
 * sessions, streams, liveness, cancel) it does for the run.
 *
 * The runner keeps the decisions. A timeout or a stop sends the executor a
 * cancel and waits for its answer: an outcome within the grace is the run
 * stopped there; none, and the run is given up here and reported
 * `detached`, since nothing here can stop it any further.
 *
 * Internal: users reach it through `jobs.remoteRunner()`.
 */
export class RemoteRunExecutor implements Executor {
  /** Which mode this executor implements. */
  readonly mode: ExecutionMode = "remote";

  /** Makes the executor's target: one at a time, shared by every run until {@link close}. */
  readonly #make: () => RemoteTarget;
  /** The target in use, made by the first run after the last {@link close}. */
  #current: RemoteTarget | undefined;
  /** What the last target said, kept across a {@link close} for the runner's info. */
  #last: { endpoint?: string; remote?: WorkerTargetInfo["remote"] } = {};
  /** The runner's logger, for the one warning a binding without messages gets. */
  readonly #logger: Logger;
  /** The runner's id: each run goes under it as the name. */
  readonly #runnerId: string;
  /** The runner's name, sent in the run block. */
  readonly #runnerName: string;
  /** Whether the warning about messages on a binding that carries none was given. */
  #warned = false;

  constructor(
    /** Makes the target for the remote executor the runs go to. */
    make: () => RemoteTarget,
    /** The runner's id and name, and its logger. */
    runner: {
      /** The runner's id. */
      id: string;
      /** The runner's display name. */
      name: string;
      /** The runner's logger. */
      logger: Logger;
    },
  ) {
    this.#make = make;
    this.#runnerId = runner.id;
    this.#runnerName = runner.name;
    this.#logger = runner.logger;
  }

  /** The target in use, made now if there is none. */
  get #target(): RemoteTarget {
    this.#current ??= this.#make();
    return this.#current;
  }

  /**
   * Where the executor is and what it last said about itself: the target's
   * view, or the last one's after a {@link close}.
   */
  describe(): { endpoint?: string; remote?: WorkerTargetInfo["remote"] } {
    const target = this.#current;
    if (target !== undefined) {
      const endpoint = target.endpoint();
      const remote = target.info();
      this.#last = {
        ...(endpoint === undefined ? {} : { endpoint }),
        ...(remote === undefined ? {} : { remote }),
      };
    }
    return this.#last;
  }

  start<TArgs>(options: ExecutorStartOptions<TArgs>): ExecutorHandle {
    const { context } = options;
    const target = this.#target;
    /** Aborted when the run is given up here: the target stops waiting. */
    const abandon = new AbortController();
    const record = this.#recordOf(options);
    /** Posts a message on the session carrying the run, once it is out. */
    let post: ((data: unknown) => boolean) | undefined;
    /** Messages sent before the run reached its session, oldest first. */
    const early: unknown[] = [];
    let settled = false;
    /** The last progress reported, as JSON. */
    let lastProgress: string | undefined;

    const attempt: EndpointAttempt = {
      job: {
        log: async (line: string) => {
          context.log(line);
          return 0;
        },
        updateProgress: async (value: unknown) => {
          // A streamed answer ends with the last progress again: one event
          // per value the handler reported, not two for the last.
          const text = JSON.stringify(value);
          if (text === lastProgress) {
            return;
          }
          lastProgress = text;
          options.events.onProgress(value as RunProgress);
        },
      },
      record,
      context: { signal: abandon.signal },
      run: {
        runnerName: this.#runnerName,
        source: context.source,
        startedAt: context.startedAt,
      },
      messages: {
        opened: (next) => {
          post = next;
          for (const data of early.splice(0)) {
            try {
              if (!this.#post(post, data, context.runId)) {
                break;
              }
            } catch (error) {
              // Too large for the session: `send()` already returned, so
              // all that is left is to say so.
              this.#logger.warn(
                "A message sent to a remote run before it reached its session was dropped",
                { runId: context.runId, error },
              );
            }
          }
        },
        received: (data) => options.events.onMessage(data),
      },
    };

    /** Why the runner asked it to stop, once it has. */
    let stopReason: string | undefined;
    /** Whether the runner's own timeout fired first. */
    let timedOut = false;
    /** Ends the wait for the executor's answer to a cancel. */
    let gaveUp: (() => void) | undefined;
    const givenUp = new Promise<"given-up">((resolve) => {
      gaveUp = () => resolve("given-up");
    });

    const call = target.run(attempt).then(
      (result): { ok: true; result: unknown } => {
        settled = true;
        return { ok: true, result };
      },
      (error: unknown): { ok: false; error: unknown } => {
        settled = true;
        return { ok: false, error };
      },
    );

    /** Sends the cancel, then gives the executor `grace` ms to answer it. */
    const escalate = (why: "timeout" | "cancelled", grace: number): void => {
      void target.stop(record, why).catch(() => {});
      const timer = setTimeout(() => {
        if (!settled) {
          abandon.abort(new Error("The run was given up here"));
          gaveUp?.();
        }
      }, grace);
      timer.unref?.();
      void call.finally(() => clearTimeout(timer));
    };

    let deadline: ReturnType<typeof setTimeout> | undefined;
    if (options.timeout > 0) {
      deadline = setTimeout(() => {
        if (settled || stopReason !== undefined) {
          return;
        }
        timedOut = true;
        escalate("timeout", options.closeTimeout);
      }, options.timeout);
      deadline.unref?.();
    }

    const done = (async (): Promise<RunOutcome> => {
      const first = await Promise.race([call, givenUp]);
      clearTimeout(deadline);
      if (post === undefined && early.length > 0) {
        // Kept for a session that never carried the run.
        early.length = 0;
        this.#warnNoSessions();
      }
      const detached = first === "given-up";
      if (timedOut) {
        return {
          status: "timeout",
          error: serializeError(
            new JobTimeoutError(options.timeout, {
              runId: context.runId,
              detached,
            }),
          ),
          ...(detached ? { detached: true } : {}),
        };
      }
      if (stopReason !== undefined) {
        return {
          status: "killed",
          error: serializeError(
            new RunKilledError(stopReason, { runId: context.runId }),
          ),
          ...(detached ? { detached: true } : {}),
        };
      }
      if (detached) {
        // Unreachable: only a timeout or a stop gives a run up.
        return { status: "failed", detached: true };
      }
      if (first.ok) {
        return { status: "success", result: first.result };
      }
      const error = toSerialized(first.error);
      // The executor's own clock (the deadline it was sent) ran out first.
      return {
        status: error.name === "JobTimeoutError" ? "timeout" : "failed",
        error,
      };
    })();

    return {
      done,
      stop: (reason, stopOptions) => {
        if (settled || stopReason !== undefined) {
          return;
        }
        stopReason = reason;
        escalate(
          "cancelled",
          stopOptions?.force === true
            ? options.killTimeout
            : options.closeTimeout + options.killTimeout,
        );
      },
      send: (message) => {
        if (settled) {
          return false;
        }
        if (post === undefined) {
          if (target.carriesSessions() === false) {
            this.#warnNoSessions();
            return false;
          }
          // Not on its session yet: kept, and sent in order once it is.
          early.push(message);
          return true;
        }
        return this.#post(post, message, context.runId);
      },
    };
  }

  /**
   * Lets go of the target's timers and sessions; the next run makes a new
   * one. Runs still live keep the target they started on, which ends their
   * waits.
   */
  close(): void {
    this.describe();
    this.#current?.close();
    this.#current = undefined;
  }

  /** Posts one message, a refusal of its size rethrown and any other failure `false`. */
  #post(
    post: (data: unknown) => boolean,
    data: unknown,
    runId: string,
  ): boolean {
    try {
      return post(data);
    } catch (error) {
      if (error instanceof RemoteMessageTooLargeError) {
        throw error;
      }
      this.#logger.debug("A run's message could not be sent", {
        runId,
        error,
      });
      return false;
    }
  }

  /** Warns once that the binding carries no messages. */
  #warnNoSessions(): void {
    if (this.#warned) {
      return;
    }
    this.#warned = true;
    this.#logger.warn(
      `runner.send() reached no run: the remote executor is reached over a binding without sessions, which carries no messages to a run (runner "${this.#runnerId}")`,
      { runnerId: this.#runnerId },
    );
  }

  /** The record the run is sent as: its id, its args, its timeout and a fence of its own. */
  #recordOf<TArgs>(options: ExecutorStartOptions<TArgs>): JobRecord {
    const { context } = options;
    return {
      id: context.runId,
      name: this.#runnerId,
      data: context.args ?? null,
      // One attempt, no retry, kept nowhere: the run's history is the runner's.
      opts: {
        priority: 0,
        attempts: 1,
        backoff: 0,
        timeout: options.timeout > 0 ? options.timeout : 0,
        removeOnComplete: true,
        removeOnFail: true,
        keepStacktraces: 0,
      },
      state: "active",
      priority: 0,
      runAt: context.startedAt,
      createdAt: context.startedAt,
      processedOn: context.startedAt,
      finishedOn: null,
      expiresAt: null,
      attemptsMade: context.attempt,
      maxAttempts: 1,
      stalledCount: 0,
      progress: null,
      returnValue: null,
      failedReason: null,
      stacktrace: [],
      lockToken: "run",
      lockExpiresAt: null,
      workerId: null,
      repeatKey: null,
      flow: null,
    };
  }
}

/** A failure as the run record stores it. */
function toSerialized(error: unknown): SerializedError {
  return serializeError(error);
}
