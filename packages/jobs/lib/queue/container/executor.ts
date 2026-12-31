import type { LogFields, Logger, SerializedError } from "@bunnery/common";
import type { JsonValue } from "@bunnery/common/contract";
import type { Subprocess } from "bun";
import type {
  ExecutorEvents,
  ExecutorHandle,
  ExecutorStartOptions,
  RunOutcome,
} from "../../runner/executors/executor";
import type { ChildToParent, ParentToChild } from "../../runner/protocol";
import type { WorkerTargetInfo } from "../../shared/workers";
import type { ContainerOwner, ResolvedContainerTarget } from "./target";
import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import { createDeferred, noopLogger, serializeError } from "@bunnery/common";
import {
  FRAME_BYTES,
  FrameDecoder,
} from "../../runner/bootstrap/container-frames";
import { toSerializable } from "../../runner/executors/spawn";
import {
  CHILD_ENV,
  JOB_CHANNEL,
  PROTOCOL_VERSION,
} from "../../runner/protocol";
import {
  ChildExitError,
  JobTimeoutError,
  ProtocolError,
  RunKilledError,
  UnrecoverableJobError,
} from "../../shared/errors";
import { stringifyBounded } from "../../shared/json";
import { readLogLevel } from "../../drivers/readers";
import { isJsonObject } from "../../remote/json";
import { parseJson, readError } from "@bunnery/common/contract";
import { clipStderr, ContainerEngine, containerName } from "./engine";
import { LineReader } from "./lines";
import {
  CONTAINER_BOOTSTRAP,
  CONTAINER_MAX_MESSAGE_BYTES,
  containerRunArgs,
} from "./target";

/** How long a container has to report `ready`, in ms: a cold start is ~0.3 s, and much more under load. */
export const CONTAINER_START_TIMEOUT = 60_000;

/** How many times a kill retries the removal while the CLI is still creating the container. */
const KILL_RETRIES = 40;

/** How many stderr lines a container keeps for an error message. */
const TAIL_LINES = 20;

/** The most characters of one stderr line kept for the error message. */
const TAIL_LINE_CHARS = 2_000;

/** The CLI's own exit codes: the engine refused (125), or the command could not run (126, 127). */
const ENGINE_CODES: ReadonlySet<number> = new Set([125, 126, 127]);

/** How long after the CLI exits its pipes may take to deliver their last lines, in ms. */
const DRAIN_GRACE = 2_000;

/**
 * How long a container retired from the pool — waiting, with no attempt —
 * has to exit after its stdin is closed, before it is killed, in ms. It has
 * nothing to unwind: no processor was imported in it, or its last one has
 * already gone.
 */
export const CONTAINER_RETIRE_GRACE = 1_000;

/** The first wait before the pool starts a spare again after one failed to start, in ms; it doubles. */
export const SPARE_RETRY_MIN = 1_000;

/** The longest wait between attempts to start a spare, in ms. */
export const SPARE_RETRY_MAX = 30_000;

/** How many lines of output a container writes before its first attempt that are kept for that attempt's log. */
const EARLY_OUTPUT_LINES = 64;

/** A pool's counts, as the worker's heartbeat record carries them. */
export type ContainerPoolInfo = NonNullable<
  NonNullable<WorkerTargetInfo["container"]>["pool"]
>;

/** What a {@link ContainerExecutor}'s pool needs from the worker. */
export interface ContainerPoolOptions {
  /** The worker's concurrency, read whenever the pool decides how many containers to keep. Defaults to 1. */
  concurrency?: () => number;
  /** Where the pool reports spares that fail to start. Defaults to a no-op logger. */
  logger?: Logger;
}

/** A deferred value, as `createDeferred` makes one. */
type Deferred<T> = ReturnType<typeof createDeferred<T>>;

/** One attempt bound to a container: what it reports into. */
interface Attempt {
  /** The run's id. */
  runId: string;
  /** The `start` message's context. */
  context: ReturnType<typeof toSerializable> & { file: string };
  /** Where the run's events go. */
  events: ExecutorEvents;
  /** The outcome, once settled. */
  outcome: Deferred<RunOutcome>;
  /** Settles when the attempt's container is gone, or back in the pool. */
  gone: Deferred<void>;
  /** How the run ended, once something decided it. */
  reported: RunOutcome | undefined;
  /** Set once `done` has settled. */
  settled: boolean;
  /** Set once the runner's result (`done` or `error`) has arrived. */
  resulted: boolean;
  /** Set once the attempt has been asked to stop. */
  stopped: boolean;
  /** The job's own output kept so far, in bytes. */
  logBytes: number;
  /** Set once the output was cut at `maxLogBytes`. */
  logCut: boolean;
  /**
   * Channel messages dropped as cut off or unreadable, each once however
   * many frames it had. The first is warned about at once, the rest only
   * counted: a processor forging frames could otherwise write the worker's
   * log a warning per line.
   */
  dropped: number;
  /** The worker-side timeout, when the run has one. */
  timeoutTimer: ReturnType<typeof setTimeout> | undefined;
}

/**
 * A runner message read off the container channel: a {@link ChildToParent},
 * but `ready`'s protocol as the image sent it, for the refusal to name.
 */
type ContainerMessage =
  | Exclude<ChildToParent, { t: "ready" }>
  | { t: "ready"; protocol: JsonValue | undefined };

/**
 * Reads a parsed channel message as the runner's: `undefined` for one of no
 * shape the runner sends (an unknown `t`, a field of the wrong type).
 */
function readContainerMessage(
  value: JsonValue | undefined,
): ContainerMessage | undefined {
  if (!isJsonObject(value)) {
    return undefined;
  }
  const t = value.t;
  if (t === "ready") {
    return { t, protocol: value.protocol };
  }
  const runId = value.runId;
  if (typeof runId !== "string") {
    return undefined;
  }
  switch (t) {
    case "started":
      return { t, runId };
    case "progress": {
      const progress = value.value;
      return typeof progress === "number" || isJsonObject(progress)
        ? { t, runId, value: progress }
        : undefined;
    }
    case "message":
      return { t, runId, data: value.data };
    case "log": {
      const level = readLogLevel(value.level);
      const { message, fields } = value;
      return level !== undefined && typeof message === "string"
        ? {
            t,
            runId,
            level,
            message,
            fields: isJsonObject(fields) ? fields : {},
          }
        : undefined;
    }
    case "output": {
      const { stream, chunk } = value;
      return (stream === "stdout" || stream === "stderr") &&
        typeof chunk === "string"
        ? { t, runId, stream, chunk }
        : undefined;
    }
    case "done":
      return { t, runId, result: value.result };
    case "error": {
      const error = value.error;
      return isSerializedError(error) ? { t, runId, error } : undefined;
    }
    default:
      return undefined;
  }
}

/** Whether a value has a serialised error's `name` and `message`. */
function isSerializedError(value: unknown): value is SerializedError {
  return (
    typeof value === "object" &&
    value !== null &&
    "name" in value &&
    typeof value.name === "string" &&
    "message" in value &&
    typeof value.message === "string"
  );
}

/** A job-channel reply's `seq`, or `undefined` for any other message. */
function readReplySeq(message: unknown): number | undefined {
  return typeof message === "object" &&
    message !== null &&
    JOB_CHANNEL in message &&
    message[JOB_CHANNEL] === "reply" &&
    "seq" in message &&
    typeof message.seq === "number"
    ? message.seq
    : undefined;
}

/** An attempt's outcome for an error. */
function fail<TError>(error: TError): RunOutcome {
  return { status: "failed", error: serializeError(error) };
}

/**
 * One container: its CLI process, its channel, and the attempt bound to it,
 * if any. Internal to {@link ContainerExecutor}.
 *
 * A container is started before its first attempt (a spare) or for it.
 * Single-use, the default, it runs that one attempt and exits. Reused
 * (`reuse: "worker"`) it says `ready` again after each attempt that ended
 * cleanly, and takes the next. It never takes a second attempt while one is
 * bound, and a single-use one never takes a second at all: {@link bind}
 * refuses.
 */
class Container {
  /** The container's name, which every kill uses. */
  readonly name = containerName();
  /** Whether it runs attempt after attempt. */
  readonly reused: boolean;
  /** How many attempts have been bound to it. */
  attempts = 0;
  /** Settles once the container is gone and its CLI has exited. Never rejects. */
  readonly exited: Promise<void>;
  /** Set once the runner has said `ready` the first time. */
  ready = false;
  /** Set once the CLI has exited. */
  cliExited = false;
  /** Set once the container is on its way out: killed, or its stdin closed. */
  retiring = false;
  /** The attempt bound to it, if any. */
  attempt: Attempt | undefined;
  /**
   * Set when it ended before taking any attempt and without being retired:
   * it never said `ready`, or said it in a protocol this worker does not
   * speak. The pool counts these as spares that failed to start.
   */
  failedToStart = false;

  readonly #owner: ContainerExecutor;
  readonly #target: ResolvedContainerTarget;
  readonly #proc: Subprocess<"pipe", "pipe", "pipe"> | undefined;
  readonly #spawnError: Error | undefined;
  /** The forced removal, once begun. */
  #killing: Promise<void> | undefined;
  /**
   * The last lines of stderr, for an error that names why: at most
   * {@link TAIL_LINES} lines of at most {@link TAIL_LINE_CHARS} characters
   * each, so a container writing huge stderr lines costs the worker a few
   * kilobytes here, not the lines.
   */
  readonly #tail: string[] = [];
  /** Output written before the first attempt was bound, kept for it. */
  readonly #early: { stream: "stdout" | "stderr"; line: string }[] = [];
  #readyTimer: ReturnType<typeof setTimeout> | undefined;
  /** Told when the container is idle, or gone. */
  readonly #onChange: (container: Container) => void;

  constructor(
    /** The executor that started it. */
    owner: ContainerExecutor,
    /** The resolved target. */
    target: ResolvedContainerTarget,
    /** Whether it runs attempt after attempt. */
    reused: boolean,
    /** How long it has to report ready, in ms. */
    startTimeout: number,
    /** Told when it is idle, or gone. */
    onChange: (container: Container) => void,
  ) {
    this.#owner = owner;
    this.#target = target;
    this.reused = reused;
    this.#onChange = onChange;
    const prefix = randomBytes(16).toString("hex");
    const gone = createDeferred<void>();
    this.exited = gone.promise;

    let proc: Subprocess<"pipe", "pipe", "pipe"> | undefined;
    let spawnError: Error | undefined;
    try {
      const env = owner.engine.env();
      proc = Bun.spawn(
        [
          owner.engine.path(env),
          ...containerRunArgs(target, {
            name: this.name,
            owner: owner.owner,
            prefix,
            processor: owner.processor,
            script: CONTAINER_BOOTSTRAP,
            markers: owner.markers(),
          }),
        ],
        { env, stdin: "pipe", stdout: "pipe", stderr: "pipe" },
      );
    } catch (error) {
      spawnError = readError(error);
    }
    this.#proc = proc;
    this.#spawnError = spawnError;
    if (!proc) {
      this.cliExited = true;
      this.failedToStart = true;
      gone.resolve();
      queueMicrotask(() => {
        onChange(this);
      });
      return;
    }
    // A container holds nothing open on the worker's account: an attempt
    // that must hold the process refs it when it is bound.
    proc.unref();

    // The longest line read from the container: `maxLogBytes`, since no line
    // longer than that can be kept as output anyway and no frame is longer
    // than FRAME_BYTES; never under a frame, never over 16 MiB. A longer line
    // is kept as its first bytes and its length, so a container writing long
    // lines, forged frames among them, costs the worker this much per stream
    // rather than the lines.
    const lineCap = Math.min(
      CONTAINER_MAX_MESSAGE_BYTES,
      Math.max(FRAME_BYTES, target.maxLogBytes),
    );
    const frames = new FrameDecoder(prefix, CONTAINER_MAX_MESSAGE_BYTES);
    const stdout = new LineReader(
      lineCap,
      (line) => {
        // A channel frame is a whole line starting with the prefix
        // (`container-frames.ts`); every other line — a line the processor
        // printed with the prefix in it included — is its output.
        const read = frames.push(line);
        if (read === undefined) {
          return;
        }
        if ("text" in read) {
          // The runner's own newline before each frame leaves an empty line
          // whenever the output before it had ended its own.
          if (line.length > 0) {
            this.#output("stdout", line);
          }
          return;
        }
        if ("tooLarge" in read) {
          this.#decide(
            fail(this.#tooLarge("a message from the container", read.tooLarge)),
          );
          void this.kill();
          return;
        }
        if ("broken" in read) {
          this.#drop(
            "A message on the container channel was cut off and dropped",
            {},
          );
          return;
        }
        if (read.cutOff) {
          this.#drop(
            "A message on the container channel was cut off and dropped",
            {},
          );
        }
        let parsed: JsonValue;
        try {
          parsed = parseJson(read.message);
        } catch {
          this.#drop(
            "An unreadable message on the container channel was dropped",
            { bytes: read.message.length },
          );
          return;
        }
        // A message of no shape the runner sends is not applied, as one
        // naming another run is not.
        const message = readContainerMessage(parsed);
        if (message !== undefined) {
          this.#onChannel(message);
        }
      },
      (head, bytes) => {
        // No frame is this long: whatever its start, it is output.
        this.#output("stdout", `${head}… [a line of ${bytes} bytes, cut]`);
      },
    );
    const stderr = new LineReader(
      lineCap,
      (line) => {
        // Clipped on the way in, and copied: the line itself can be up to
        // `lineCap`, and a slice of a long string can keep the whole of it
        // alive.
        this.#tail.push(
          line.length > TAIL_LINE_CHARS
            ? Buffer.from(line.slice(0, TAIL_LINE_CHARS), "utf8").toString(
                "utf8",
              )
            : line,
        );
        if (this.#tail.length > TAIL_LINES) {
          this.#tail.shift();
        }
        this.#output("stderr", line);
      },
      (head, bytes) =>
        this.#output("stderr", `${head}… [a line of ${bytes} bytes, cut]`),
    );

    const drain = async (
      stream: ReadableStream<Uint8Array>,
      reader: LineReader,
    ): Promise<void> => {
      try {
        for await (const chunk of stream) {
          reader.push(chunk);
        }
      } catch {
        // The stream ends with the CLI; nothing to report.
      } finally {
        reader.end();
      }
    };
    const drained = Promise.all([
      drain(proc.stdout, stdout),
      drain(proc.stderr, stderr),
    ]);

    this.#readyTimer = setTimeout(() => {
      if (this.ready || this.cliExited) {
        return;
      }
      if (this.attempt) {
        this.#decide(
          fail(
            new ChildExitError(null, null, {
              runId: this.attempt.runId,
              reason: "the container never reported ready",
              stderr: this.stderr(),
            }),
          ),
        );
      }
      void this.kill();
    }, startTimeout);
    this.#readyTimer.unref?.();

    void this.#watch(proc, drained, gone);
  }

  /**
   * Waits for the CLI to exit, settles the bound attempt, and makes sure the
   * container is gone before `exited` settles.
   */
  async #watch(
    proc: Subprocess<"pipe", "pipe", "pipe">,
    drained: Promise<void[]>,
    gone: Deferred<void>,
  ): Promise<void> {
    const code = await proc.exited;
    this.cliExited = true;
    clearTimeout(this.#readyTimer);
    // The pipes close with the CLI; a bounded wait for their last lines.
    await Promise.race([drained, Bun.sleep(DRAIN_GRACE)]);
    const killed = this.#killing !== undefined;
    // The CLI's own codes — 125 the engine refused, 126 and 127 the
    // command could not run — before the runner said `ready`: no container
    // ran a runner, so there is no container exit code to report.
    const engineError = ENGINE_CODES.has(code) && !this.ready;
    if (this.attempts === 0 && !this.#retired) {
      this.failedToStart = true;
    }
    const attempt = this.attempt;
    if (attempt && !attempt.settled) {
      // A container this worker killed reports what the kill made of it:
      // 137, or 143 when the runner inside stopped itself first, or 0 when
      // its result had arrived and it exited cleanly before the kill took.
      // Never the CLI's own code, nor a signal the CLI died of.
      const exitCode = killed
        ? code === 143 || (code === 0 && attempt.resulted)
          ? code
          : 137
        : proc.signalCode !== null || engineError
          ? null
          : code;
      this.#warnDropped(attempt);
      this.#settle(attempt, {
        ...(attempt.reported ??
          fail(
            engineError
              ? new ChildExitError(null, null, {
                  runId: attempt.runId,
                  reason: "the container could not be started",
                  stderr: this.stderr(),
                })
              : new ChildExitError(exitCode, null, {
                  runId: attempt.runId,
                  stderr: this.stderr(),
                }),
          )),
        exitCode,
        signal: killed && exitCode === 137 ? "SIGKILL" : null,
      });
    }

    // Gone, not merely decided. The CLI is attached and runs with `--rm`,
    // so when it exits by itself the engine has already destroyed the
    // container — killed by name or not: the `kill` and `rm` commands of a
    // kill go on in the background (tracked in `removals`), and `exited`
    // does not wait for those CLIs to return, which took longer than the
    // container itself. One whose CLI did not end normally is removed by
    // name first.
    const killing = this.#killing;
    if (killing) {
      if (proc.signalCode !== null) {
        await killing;
      } else {
        this.#owner.removals.add(killing);
        void killing.finally(() => this.#owner.removals.delete(killing));
      }
    } else if (proc.signalCode !== null || engineError) {
      await this.#owner.engine
        .exec(["rm", "--force", this.name])
        .catch(() => undefined);
    }
    attempt?.gone.resolve();
    gone.resolve();
    this.#onChange(this);
  }

  /** Set when the pool retired it: its end is no failure to start. */
  #retired = false;

  /** The last lines of the container's stderr, clipped, for an error message. */
  stderr(): string {
    return clipStderr(this.#tail.join("\n"));
  }

  /** Whether it is waiting for an attempt and may take one now. */
  get idle(): boolean {
    return (
      this.ready &&
      this.attempt === undefined &&
      !this.retiring &&
      !this.cliExited
    );
  }

  /** Whether it is still starting, with no attempt bound: a spare on its way. */
  get starting(): boolean {
    return (
      !this.ready &&
      this.attempt === undefined &&
      !this.retiring &&
      !this.cliExited
    );
  }

  /**
   * Binds one attempt to this container. Refused — a thrown `Error`, which
   * is a bug in the caller, never a user's mistake — for a single-use
   * container that has had one already, and for any container with one
   * bound: an attempt's container, its stdin and its output are its own.
   */
  bind<TArgs>(options: ExecutorStartOptions<TArgs>): ExecutorHandle {
    if (this.attempt !== undefined || (!this.reused && this.attempts > 0)) {
      throw new Error(
        `container ${this.name} already ran an attempt and cannot take another`,
      );
    }
    this.attempts++;
    if (!this.#proc) {
      const done = Promise.resolve(fail(this.#spawnError));
      return {
        done,
        exited: Promise.resolve(),
        stop: () => {},
        send: () => false,
      };
    }
    const context = {
      ...toSerializable(options),
      file: this.#owner.processor,
    };
    const attempt: Attempt = {
      runId: context.runId,
      context,
      events: options.events,
      outcome: createDeferred<RunOutcome>(),
      gone: createDeferred<void>(),
      reported: undefined,
      settled: false,
      resulted: false,
      stopped: false,
      logBytes: 0,
      logCut: false,
      dropped: 0,
      timeoutTimer: undefined,
    };
    this.attempt = attempt;
    if (options.waitToExit) {
      this.#proc.ref();
    }
    // What the container wrote before this attempt — the engine's or Bun's
    // own lines while it started — goes to its first attempt's log.
    for (const { stream, line } of this.#early.splice(0)) {
      this.#output(stream, line);
    }

    if (this.cliExited) {
      // Gone while it waited: its exit was handled with no attempt to
      // settle, so this one settles here.
      this.#settle(attempt, {
        ...fail(
          new ChildExitError(null, null, {
            runId: attempt.runId,
            reason: "the container exited before its attempt started",
            stderr: this.stderr(),
          }),
        ),
        exitCode: null,
        signal: null,
      });
      attempt.gone.resolve();
    } else if (this.ready) {
      this.#sendStart(attempt);
    }

    attempt.timeoutTimer =
      options.timeout > 0
        ? setTimeout(() => {
            if (attempt.settled) {
              return;
            }
            attempt.reported ??= {
              status: "timeout",
              error: serializeError(
                new JobTimeoutError(options.timeout, { runId: attempt.runId }),
              ),
            };
            this.#escalate(attempt, "timeout");
          }, options.timeout)
        : undefined;
    attempt.timeoutTimer?.unref?.();

    return {
      done: attempt.outcome.promise,
      exited: attempt.gone.promise,
      stop: (reason, stopOptions) => {
        if (attempt.settled) {
          return;
        }
        attempt.stopped = true;
        if (attempt.resulted) {
          // The result is in, and the runner ends the run by itself once it
          // has written it: killing now would only report a kill that did
          // not decide anything. A backstop, in case it never does.
          const backstop = setTimeout(() => {
            if (!attempt.settled) {
              void this.kill();
            }
          }, this.#target.closeTimeout);
          backstop.unref?.();
          return;
        }
        attempt.reported ??= {
          status: "killed",
          error: serializeError(
            new RunKilledError(reason, { runId: attempt.runId }),
          ),
        };
        this.#escalate(attempt, "kill", stopOptions?.force);
      },
      send: (message) => this.#sendMessage(attempt, message),
    };
  }

  /**
   * Retires a container no attempt is using: closes its stdin, which its
   * runner reads as its worker gone and exits on, and kills it after
   * {@link CONTAINER_RETIRE_GRACE} if it has not. `force` kills at once.
   */
  retire(force = false): void {
    this.#retired = true;
    if (this.retiring && !force) {
      return;
    }
    this.retiring = true;
    if (force || !this.#proc) {
      void this.kill();
      return;
    }
    try {
      void Promise.resolve(this.#proc.stdin.end()).catch(() => undefined);
    } catch {
      // Already closed.
    }
    const timer = setTimeout(() => {
      if (!this.cliExited) {
        void this.kill();
      }
    }, CONTAINER_RETIRE_GRACE);
    timer.unref?.();
  }

  /** Removes the container by name, for certain, once. */
  kill(): Promise<void> {
    this.retiring = true;
    const proc = this.#proc;
    if (!proc) {
      return Promise.resolve();
    }
    const engine = this.#owner.engine;
    this.#killing ??= (async () => {
      await engine
        .exec(["kill", "--signal=KILL", this.name])
        .catch(() => undefined);
      await engine.exec(["rm", "--force", this.name]).catch(() => undefined);
      // Removing a container that does not exist yet does nothing, and the
      // CLI may still be creating it: try again until the CLI, which waits
      // on the container it started, has exited.
      for (let tries = 1; !this.cliExited && tries <= KILL_RETRIES; tries++) {
        // Woken by the CLI's exit, so a removal that took is seen at once.
        await Promise.race([proc.exited, Bun.sleep(Math.min(tries, 4) * 250)]);
        if (!this.cliExited) {
          await engine
            .exec(["rm", "--force", this.name])
            .catch(() => undefined);
        }
      }
      if (!this.cliExited) {
        // Nothing left to remove after all that: the CLI is stuck, not a
        // container, so the CLI goes.
        proc.kill("SIGKILL");
      }
    })();
    return this.#killing;
  }

  /** Writes one message to the container's stdin. */
  #write(message: ParentToChild): "sent" | "too-large" | "closed" {
    const proc = this.#proc!;
    const json = stringifyBounded(message, CONTAINER_MAX_MESSAGE_BYTES);
    if (json.startsWith('{"__truncated":true')) {
      return "too-large";
    }
    try {
      // Under backpressure the write returns a promise: a broken pipe
      // surfaces on it or on the flush, and the child's exit says what
      // happened, so neither may reject unhandled.
      void Promise.resolve(proc.stdin.write(`${json}\n`)).catch(
        () => undefined,
      );
      void Promise.resolve(proc.stdin.flush()).catch(() => undefined);
      return "sent";
    } catch {
      return "closed";
    }
  }

  /** Sends the bound attempt's `start`, once the runner is ready for it. */
  #sendStart(attempt: Attempt): void {
    if (this.#killing) {
      return;
    }
    // Sent even when a stop has already been asked for: the runner inside
    // has the `close` already, and ends the run without importing the
    // processor.
    const sent = this.#write({
      t: "start",
      runId: attempt.runId,
      ctx: attempt.context,
    });
    if (sent === "too-large") {
      const bytes = Buffer.byteLength(JSON.stringify(attempt.context), "utf8");
      this.#decide(fail(this.#tooLarge("the job's input", bytes)));
      void this.kill();
    }
  }

  /** Sends a handler message (a job-channel reply) to the bound attempt. */
  #sendMessage<TMessage>(attempt: Attempt, message: TMessage): boolean {
    if (this.attempt !== attempt) {
      return false;
    }
    const sent = this.#write({
      t: "message",
      runId: attempt.runId,
      data: message,
    });
    if (sent !== "too-large") {
      return sent === "sent";
    }
    // A reply too large to send goes back as the error it is, so the
    // processor's request rejects rather than waiting for ever.
    const seq = readReplySeq(message);
    if (seq !== undefined) {
      const bytes = Buffer.byteLength(JSON.stringify(message), "utf8");
      return (
        this.#write({
          t: "message",
          runId: attempt.runId,
          data: {
            [JOB_CHANNEL]: "reply",
            seq,
            error: serializeError(this.#tooLarge("a reply", bytes)),
          },
        }) === "sent"
      );
    }
    return false;
  }

  /** Asks the bound attempt to stop: `close`, then a kill after `closeTimeout`. */
  #escalate(
    attempt: Attempt,
    reason: "timeout" | "stop" | "kill" | "lock-lost",
    force = false,
  ): void {
    if (attempt.settled) {
      return;
    }
    if (force) {
      void this.kill();
      return;
    }
    this.#write({ t: "close", runId: attempt.runId, reason });
    const timer = setTimeout(() => {
      if (!attempt.settled) {
        void this.kill();
      }
    }, this.#target.closeTimeout);
    timer.unref?.();
  }

  /** Records how the bound attempt ended, unless something already did. */
  #decide(outcome: RunOutcome): void {
    if (this.attempt) {
      this.attempt.reported ??= outcome;
    }
  }

  /** Settles an attempt's `done`, once. */
  #settle(attempt: Attempt, outcome: RunOutcome): void {
    if (attempt.settled) {
      return;
    }
    attempt.settled = true;
    clearTimeout(attempt.timeoutTimer);
    attempt.outcome.resolve(outcome);
  }

  /** The error for a message over the channel's limit. */
  #tooLarge(what: string, bytes: number): UnrecoverableJobError {
    return new UnrecoverableJobError(
      `The container channel refused ${what} of ${bytes} bytes, over its limit of ${CONTAINER_MAX_MESSAGE_BYTES}`,
      {
        ...(this.attempt ? { runId: this.attempt.runId } : {}),
        bytes,
        maxBytes: CONTAINER_MAX_MESSAGE_BYTES,
        reason: "payload-too-large",
      },
    );
  }

  /**
   * The job's own output, kept up to `maxLogBytes` per attempt. Before the
   * first attempt it is held for it (a few lines at most); between the
   * attempts of a reused container it belongs to no job, and is dropped
   * rather than handed to the next one.
   */
  #output(stream: "stdout" | "stderr", line: string): void {
    const attempt = this.attempt;
    if (!attempt || attempt.settled) {
      if (this.attempts === 0 && this.#early.length < EARLY_OUTPUT_LINES) {
        this.#early.push({ stream, line });
      }
      return;
    }
    if (attempt.logCut) {
      return;
    }
    const bytes = Buffer.byteLength(line, "utf8") + 1;
    const max = this.#target.maxLogBytes;
    if (attempt.logBytes + bytes > max) {
      attempt.logCut = true;
      attempt.events.onOutputLimit?.(max, attempt.logBytes + bytes);
      return;
    }
    attempt.logBytes += bytes;
    attempt.events.onOutput(stream, line);
  }

  /** Warns about the first dropped channel message of an attempt; counts the rest. */
  #drop(message: string, fields: LogFields): void {
    const attempt = this.attempt;
    if (!attempt) {
      return;
    }
    attempt.dropped++;
    if (attempt.dropped === 1) {
      attempt.events.onLog("warn", message, {
        runId: attempt.runId,
        ...fields,
      });
    }
  }

  /** The one line that totals an attempt's dropped messages, when there were several. */
  #warnDropped(attempt: Attempt): void {
    if (attempt.dropped > 1) {
      attempt.events.onLog(
        "warn",
        `${attempt.dropped} messages on the container channel were dropped as cut off or unreadable in all`,
        { runId: attempt.runId, dropped: attempt.dropped },
      );
    }
  }

  /** One message from the runner. */
  #onChannel(message: ContainerMessage): void {
    if (message.t === "ready") {
      this.#onReady(message.protocol);
      return;
    }
    const attempt = this.attempt;
    if (!attempt || attempt.settled || message.runId !== attempt.runId) {
      // Not this attempt's: a reused container's earlier run, or a run never
      // started here. Nothing is applied.
      return;
    }
    switch (message.t) {
      case "progress":
        attempt.events.onProgress(message.value);
        break;
      case "message":
        attempt.events.onMessage(message.data);
        break;
      case "log":
        attempt.events.onLog(message.level, message.message, message.fields);
        break;
      case "done":
        attempt.resulted = true;
        attempt.reported ??= { status: "success", result: message.result };
        break;
      case "error":
        attempt.resulted = true;
        attempt.reported ??= { status: "failed", error: message.error };
        break;
      default:
        break;
    }
  }

  /** The runner said it is ready: for its first attempt, or for the next. */
  #onReady(protocol: JsonValue | undefined): void {
    if (protocol !== PROTOCOL_VERSION) {
      if (this.attempt) {
        this.#decide(
          fail(
            new ProtocolError(
              "container channel",
              `the image's @bunnery/jobs speaks protocol ${String(protocol)}, this worker ${PROTOCOL_VERSION}`,
              { runId: this.attempt.runId },
            ),
          ),
        );
      }
      void this.kill();
      return;
    }
    const attempt = this.attempt;
    if (!this.ready) {
      this.ready = true;
      clearTimeout(this.#readyTimer);
      if (attempt) {
        this.#sendStart(attempt);
      } else {
        this.#onChange(this);
      }
      return;
    }
    if (!this.reused) {
      // A single-use container says `ready` once; a second is not the
      // runner's, and changes nothing.
      return;
    }
    // A `ready` after the first: a reused container's runner has ended the
    // bound attempt cleanly and replaced its thread. One that comes before
    // the attempt's result is not a word this worker reuses a container on.
    if (!attempt || !attempt.resulted) {
      void this.kill();
      return;
    }
    this.#warnDropped(attempt);
    this.#settle(attempt, {
      ...attempt.reported!,
      exitCode: attempt.reported!.status === "success" ? 0 : 1,
      signal: null,
    });
    this.attempt = undefined;
    this.#proc?.unref();
    if (attempt.stopped) {
      // Asked to stop as it finished: not handed out again.
      this.retire();
    }
    attempt.gone.resolve();
    this.#onChange(this);
  }
}

/**
 * Runs attempts in containers, from a pool: the parent half of the stdio
 * channel, and the spares or reused containers kept for it.
 *
 * **The pool.** With `reuse: "never"` (the default), every attempt gets a
 * container no attempt has used, and that container exits with its attempt.
 * `spares` of them (by default the smaller of the worker's concurrency and
 * 2) are kept started and waiting, so an attempt need not wait for an
 * engine's start; another is started as each is taken, and while spares
 * fail to start the pool waits, from {@link SPARE_RETRY_MIN} doubling to
 * {@link SPARE_RETRY_MAX}, and says so once. With `reuse: "worker"`, up to
 * the worker's concurrency containers are kept and run attempt after
 * attempt, each on a fresh thread inside it, started as attempts need them.
 * One is reused only after an attempt that ended cleanly (its result
 * written, nothing asked to stop it), and replaced after `recycleAfter`
 * attempts; any other end retires it.
 *
 * **The channel.** The container's stdin carries the worker's messages, one
 * JSON line each. Its stdout carries the runner's messages, in frames of at
 * most 4096 bytes, each written whole on a line of its own starting with a
 * random prefix generated per container and passed on its command line
 * (`container-frames.ts`), so nothing else writing to stdout can land inside
 * one. Every other line — one containing the prefix included — is the job's
 * own output (a stray `console.log`, a subprocess) and becomes a job log
 * line, as stderr's lines do. A job can forge frames, but only for its own
 * attempt, whose result it could misreport anyway: a message naming another
 * run is never applied. In a reused container a job that keeps running past
 * its result could forge frames for the next one, which is why reuse is for
 * trusted code. The messages are the child channel's, unchanged.
 *
 * **Bounds.** Every message sent is bounded by `stringifyBounded`, and every
 * message read by {@link CONTAINER_MAX_MESSAGE_BYTES}, from its first frame's
 * count: a message past it fails the attempt for good (an
 * `UnrecoverableJobError`), never truncated.
 * The job's own output is kept up to the target's `maxLogBytes`.
 *
 * **Stopping.** `stop` sends `close` on the channel; after `closeTimeout` the
 * container is killed by name (`kill`, then `rm --force`), which also covers
 * a container still being created: removal is retried until the CLI exits.
 * A forced `stop` kills at once, with no `close` first. A `stop` that lands
 * after the result arrived kills nothing: the runner is already ending the
 * run. One that lands before it decides the attempt (`killed`); if the
 * processor still finished and its container exited 0 before the kill took,
 * the outcome is `killed` with exit code 0 — what happened, both halves of
 * it. The CLI process itself is never the thing killed while it has a
 * container, since killing it leaves the container running. A killed attempt
 * reports exit code 137, as the container's own kill does.
 *
 * `done` settles when the outcome is known: for a single-use container once
 * its CLI has exited, for a reused one once its runner is ready for the next
 * attempt. `exited` settles once the container is gone — which for an
 * attached `docker run --rm` is when the CLI exits by itself, after a kill
 * too, without waiting for the `kill` and `rm` commands to return — or, for
 * a reused container, once it is back in the pool. A CLI that died of a
 * signal is followed by a removal by name before `exited` settles.
 */
export class ContainerExecutor {
  /** The engine every attempt's container runs on. */
  readonly engine: ContainerEngine;
  /**
   * The kills still running after their container's `exited` has settled:
   * the `docker kill` and `docker rm --force` commands, which return after
   * the container they removed is already gone. Kept so they are not lost
   * track of; nothing waits for them.
   */
  readonly removals = new Set<Promise<void>>();
  /** Whose containers these are, for their labels. */
  readonly owner: ContainerOwner;
  /** The processor's path inside the image. */
  readonly processor: string;

  readonly #target: ResolvedContainerTarget;
  readonly #startTimeout: number;
  readonly #concurrency: () => number;
  readonly #logger: Logger;
  /** Every container started and not yet gone. */
  readonly #containers = new Set<Container>();
  /** How many containers this executor has started. */
  #started = 0;
  /** Set by {@link close}: nothing new is kept, and idle containers go. */
  #closed = false;
  /** Set once {@link fill} has been called: spares are kept from then on. */
  #filling = false;
  /** Spares that failed to start in a row, for the retry's wait. */
  #failures = 0;
  /** The pending retry after a spare failed to start. */
  #retryTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    /** The resolved target. */
    target: ResolvedContainerTarget,
    /** Whose containers these are, for their labels. */
    owner: ContainerOwner,
    /** The processor's path inside the image. */
    processor: string,
    /** How long a container has to report ready, in ms. */
    startTimeout: number = CONTAINER_START_TIMEOUT,
    /** What the pool needs from the worker. */
    pool: ContainerPoolOptions = {},
  ) {
    this.#target = target;
    this.owner = owner;
    this.processor = processor;
    this.#startTimeout = startTimeout;
    this.#concurrency = pool.concurrency ?? (() => 1);
    this.#logger = pool.logger ?? noopLogger;
    this.engine = new ContainerEngine(target);
  }

  /** The variables @bunnery/jobs sets in every container. */
  markers(): Record<string, string> {
    return containerMarkers(this.owner, this.processor, this.#target.reuse);
  }

  /** The worker's concurrency, at least 1. */
  #slots(): number {
    return Math.max(1, Math.floor(this.#concurrency()));
  }

  /** How many spares to keep: the target's, or the smaller of the concurrency and 2. */
  #spares(): number {
    if (this.#target.reuse !== "never") {
      return 0;
    }
    return this.#target.spares ?? Math.min(this.#slots(), 2);
  }

  /**
   * Starts one attempt: in a waiting container when the pool has one, else
   * in a container started for it.
   */
  start<TArgs>(options: ExecutorStartOptions<TArgs>): ExecutorHandle {
    let chosen: Container | undefined;
    for (const container of this.#containers) {
      // A single-use container is handed out once, ever.
      if (container.idle && (container.reused || container.attempts === 0)) {
        chosen = container;
        break;
      }
    }
    if (!chosen && this.#target.reuse === "never") {
      // A spare still starting is as good as one started now, and sooner.
      for (const container of this.#containers) {
        if (container.starting && container.attempts === 0) {
          chosen = container;
          break;
        }
      }
    }
    chosen ??= this.#spawn();
    const handle = chosen.bind(options);
    if (this.#filling) {
      this.fill();
    }
    return handle;
  }

  /**
   * Keeps the spares started: called by `worker.run()` once the start-up
   * checks have passed, and again whenever one is taken or gone. Nothing
   * for `reuse: "worker"`, whose containers start with the attempts that
   * need them, nor with `spares: 0`, nor once closed.
   */
  fill(): void {
    this.#filling = true;
    if (this.#closed || this.#retryTimer !== undefined) {
      return;
    }
    let waiting = 0;
    for (const container of this.#containers) {
      if ((container.idle || container.starting) && container.attempts === 0) {
        waiting++;
      }
    }
    for (let i = waiting; i < this.#spares(); i++) {
      this.#spawn();
    }
  }

  /** What the pool holds now, for the worker's heartbeat record. */
  info(): ContainerPoolInfo {
    let idle = 0;
    let starting = 0;
    let busy = 0;
    for (const container of this.#containers) {
      if (container.attempt !== undefined) {
        busy++;
      } else if (container.idle) {
        idle++;
      } else if (container.starting) {
        starting++;
      }
    }
    return {
      reuse: this.#target.reuse,
      ...(this.#target.reuse === "never" ? { spares: this.#spares() } : {}),
      idle,
      starting,
      busy,
      started: this.#started,
    };
  }

  /**
   * Stops keeping containers, and retires every one no attempt is using —
   * closing its stdin, or killing it at once with `force`. Resolves once
   * every container is gone, those whose attempts end later included; the
   * caller bounds the wait, and stops the attempts still running.
   */
  close(options: { force?: boolean } = {}): Promise<void> {
    this.#closed = true;
    clearTimeout(this.#retryTimer);
    this.#retryTimer = undefined;
    const all = [...this.#containers];
    for (const container of all) {
      if (container.attempt === undefined) {
        container.retire(options.force);
      }
    }
    return Promise.all(
      all.map(async (container) => await container.exited),
    ).then(() => undefined);
  }

  /** Starts one container, counted in the pool. */
  #spawn(): Container {
    this.#started++;
    const container = new Container(
      this,
      this.#target,
      this.#target.reuse === "worker",
      this.#startTimeout,
      (changed) => {
        this.#changed(changed);
      },
    );
    this.#containers.add(container);
    return container;
  }

  /** A container became idle, or is gone. */
  #changed(container: Container): void {
    if (container.cliExited) {
      this.#containers.delete(container);
      if (container.failedToStart) {
        this.#spareFailed(container);
      } else if (this.#filling) {
        this.fill();
      }
      return;
    }
    if (!container.idle) {
      return;
    }
    if (container.attempts === 0) {
      // A spare, ready for its attempt.
      if (this.#failures > 0) {
        this.#logger.info("Spare containers are starting again", {
          failures: this.#failures,
        });
        this.#failures = 0;
      }
      if (this.#closed) {
        container.retire();
      }
      return;
    }
    // A reused container back from a clean attempt.
    let reused = 0;
    for (const other of this.#containers) {
      if (!other.retiring) {
        reused++;
      }
    }
    if (
      this.#closed ||
      container.attempts >= this.#target.recycleAfter ||
      reused > this.#slots()
    ) {
      container.retire();
    }
  }

  /** A spare ended before it ever said `ready`: wait, then try again. */
  #spareFailed(container: Container): void {
    if (this.#closed) {
      return;
    }
    this.#failures++;
    if (this.#failures === 1) {
      this.#logger.warn(
        "A spare container failed to start; the pool keeps trying, waiting longer each time",
        { container: container.name, stderr: container.stderr() },
      );
    }
    if (this.#retryTimer !== undefined) {
      return;
    }
    const wait = Math.min(
      SPARE_RETRY_MAX,
      SPARE_RETRY_MIN * 2 ** Math.min(this.#failures - 1, 10),
    );
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = undefined;
      this.fill();
    }, wait);
    this.#retryTimer.unref?.();
  }
}

/** The job log line that says a container attempt's output was cut. */
export function containerOutputCutNotice(maxLogBytes: number): string {
  return `[bun-jobs] container output cut at maxLogBytes (${maxLogBytes} bytes): the rest of this attempt's stdout and stderr was dropped`;
}

/**
 * The variables @bunnery/jobs sets in a container. The run's own id is not
 * among them: a container can start before its attempt exists, so the runner
 * inside sets `BUN_JOBS_RUN_ID` when the attempt starts.
 */
export function containerMarkers(
  owner: ContainerOwner,
  processor: string,
  reuse: "never" | "worker" = "never",
): Record<string, string> {
  return {
    [CHILD_ENV.marker]: "1",
    [CHILD_ENV.mode]: "container",
    [CHILD_ENV.namespace]: owner.namespace,
    [CHILD_ENV.runnerId]: owner.queue,
    [CHILD_ENV.file]: processor,
    ...(reuse === "worker" ? { [CHILD_ENV.reuse]: "worker" } : {}),
  };
}
