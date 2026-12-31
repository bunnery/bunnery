import type { Subprocess } from "bun";
import process from "node:process";
import { isJsonObject } from "../json";
import type { JsonObject } from "@bunnery/contract";
import { parseJson } from "@bunnery/contract";

/**
 * Runs an executor as a separate process, in any language, for a test: it
 * starts the command, waits for it to say where it listens, and can freeze
 * it (SIGSTOP: its port and connections stay open and silent), thaw it, ask
 * it to stop (SIGTERM, for drain), or kill it. It keeps the jobs the
 * process reports starting, one `{"ran":"<name>","job":"<id>","attempt":<n>,"at":<ms>}`
 * line each, and the last of its stderr. A run cut short must not leave a frozen process behind, so the
 * process lives at most `maxLifetimeMs` where coreutils' `timeout` exists,
 * and every one still alive is killed when the calling process exits.
 */

/** A line the process printed, parsed when it is a JSON object. */
export interface ExecutorLine {
  /** The line, without its end. */
  readonly text: string;
  /** The line parsed, when it is a JSON object; otherwise undefined. */
  readonly json?: JsonObject;
}

/** One job start the process reported. */
export interface ExecutorStart {
  /** The job's name. */
  readonly ran: string;
  /** The job's id. */
  readonly job: string;
  /** The attempt. */
  readonly attempt: number;
  /** When it started, in ms since the epoch (one clock: the same machine). */
  readonly at: number;
}

/**
 * The options that name the executor in messages, see its stderr as it
 * arrives, and deliver its control signals: kept together so that they can
 * be offered, or withheld, as one.
 */
interface SpawnExecutorControls {
  /** What messages call it, e.g. `"rust"`. Default the command's first word. */
  readonly label?: string;
  /** Called with every chunk of its stderr, as it arrives (it is also passed on to this process's stderr). */
  readonly onStderr?: (chunk: Uint8Array) => void;
  /**
   * Delivers each control signal instead of `process.kill`, for an executor
   * this process cannot signal itself: one in a container, where `SIGSTOP`
   * is `docker pause`, `SIGCONT` `docker unpause`, `SIGTERM`
   * `docker kill -s TERM` and `SIGKILL` `docker kill`. With it set, the ready
   * line's `pid` is ignored and `pid` is the spawned command's.
   *
   * Bound a container's life inside it with a small POSIX `sh` watchdog
   * that passes `SIGTERM` to the executor alone and keeps its stdin: run the
   * executor in the background, trap `TERM` to `kill -TERM` it, kill it
   * after its lifetime from a background `sleep`, and wait for it again
   * after each trap. Not coreutils' `timeout`: some images ship a `timeout`
   * that exits 143 on `SIGTERM` whatever the executor returned, and without
   * `--foreground` it ends the executor's process group before it drains.
   */
  readonly signal?: (
    signal: "SIGSTOP" | "SIGCONT" | "SIGTERM" | "SIGKILL",
  ) => void | Promise<void>;
}

/** Options for {@link spawnExecutor}. */
export interface SpawnExecutorOptions extends SpawnExecutorControls {
  /** The command and its arguments, e.g. `["./target/release/executor"]` or `[process.execPath, "executor.ts"]`. */
  readonly command: readonly string[];
  /** Variables added to the process's environment (the caller's own are passed too). */
  readonly env?: Readonly<Record<string, string>>;
  /** Its working directory. Default the caller's. */
  readonly cwd?: string;
  /** How long it may take to say where it listens, in ms. Default `20_000`. */
  readonly readyTimeoutMs?: number;
  /** The longest it lives, in ms, where `timeout` exists. Default `300_000`. */
  readonly maxLifetimeMs?: number;
  /**
   * Reads the URL from a line of its stdout; the first that returns one
   * means it is ready. Default: a JSON line `{"listening":"<url>"}`. When
   * that line is JSON with a numeric `pid`, that process is the one frozen
   * and killed (an executor started by a shell or a launcher reports its
   * own).
   */
  readonly ready?: (line: ExecutorLine) => string | undefined;
  /** Called with every line of its stdout, the ready line included. */
  readonly onLine?: (line: ExecutorLine) => void;
}

/** A running executor process. */
export interface SpawnedExecutor {
  /** Where it listens, as its ready line said. */
  readonly url: string;
  /** Its process id: the one frozen, thawed and killed. */
  readonly pid: number;
  /** The jobs it reported starting, in order. */
  readonly ran: readonly ExecutorStart[];
  /** The last 64 KiB of what it wrote on stderr, for a failure's message. */
  readonly output: string;
  /**
   * Settles with its exit code once it has exited, or `null` when a signal
   * ended it (a code of 128 or more, the way `timeout` and shells report a
   * signal, reads `null` too).
   */
  readonly exited: Promise<number | null>;
  /** Stops it where it is (SIGSTOP). Settles once the signal is sent. */
  freeze: () => Promise<void>;
  /** Lets a frozen process run on (SIGCONT). Settles once the signal is sent. */
  thaw: () => Promise<void>;
  /** Asks it to stop (SIGTERM), as a platform's stop does. Settles once the signal is sent: await `exited` for the end. */
  stop: () => Promise<void>;
  /** Kills it (SIGKILL), thawed first, and waits for it to exit. */
  kill: () => Promise<void>;
}

/** Reads `{"listening": url}`. */
function listeningLine(line: ExecutorLine): string | undefined {
  const url = line.json?.listening;
  return typeof url === "string" ? url : undefined;
}

/** The most stderr kept, in characters. */
const MAX_OUTPUT = 64 * 1024;

/** A `{"ran": …}` line as a start, or undefined. */
function startOf(json: JsonObject | undefined): ExecutorStart | undefined {
  if (typeof json?.ran !== "string") {
    return undefined;
  }
  return {
    ran: json.ran,
    job: typeof json.job === "string" ? json.job : "",
    attempt: typeof json.attempt === "number" ? json.attempt : 0,
    at: typeof json.at === "number" ? json.at : Date.now(),
  };
}

/** The coreutils `timeout` that bounds a process's life, when there is one. */
const TIMEOUT_BIN = Bun.which("timeout");
/** Processes still alive, killed when this process exits. */
const alive = new Set<number>();
let reaping = false;

/** Kills every process still alive at this one's exit. */
function reapAtExit(): void {
  if (reaping) {
    return;
  }
  reaping = true;
  process.once("exit", () => {
    for (const pid of alive) {
      try {
        process.kill(pid, "SIGCONT");
        process.kill(pid, "SIGKILL");
      } catch {
        // Already gone.
      }
    }
  });
}

/** Parses `text` as a line. */
function lineOf(text: string): ExecutorLine {
  if (text.startsWith("{")) {
    try {
      const json = parseJson(text);
      if (isJsonObject(json)) {
        return { text, json };
      }
    } catch {
      // Not JSON after all.
    }
  }
  return { text };
}

/**
 * Starts an executor process and resolves once it says where it listens.
 * Its stderr is passed on to this process's. The process must print its URL
 * on stdout (by default as `{"listening":"http://127.0.0.1:<port>/<path>"}`)
 * after it is ready for requests.
 *
 * @throws {Error} when it exits or stays silent past `readyTimeoutMs`
 *   before saying where it listens; it is killed first.
 */
export async function spawnExecutor(
  options: SpawnExecutorOptions,
): Promise<SpawnedExecutor> {
  if (options.command.length === 0) {
    throw new TypeError("spawnExecutor: command is empty");
  }
  reapAtExit();
  const lifetimeS = Math.max(
    1,
    Math.ceil((options.maxLifetimeMs ?? 300_000) / 1000),
  );
  const command =
    TIMEOUT_BIN === null
      ? [...options.command]
      : [TIMEOUT_BIN, "-s", "KILL", String(lifetimeS), ...options.command];
  const proc: Subprocess<"ignore", "pipe", "pipe"> = Bun.spawn(command, {
    env: { ...process.env, ...options.env },
    cwd: options.cwd,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const label = options.label ?? options.command[0];
  let output = "";
  void (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of proc.stderr) {
      process.stderr.write(chunk);
      options.onStderr?.(chunk);
      output = (output + decoder.decode(chunk, { stream: true })).slice(
        -MAX_OUTPUT,
      );
    }
  })();
  const ran: ExecutorStart[] = [];
  const ready = options.ready ?? listeningLine;
  const started = Promise.withResolvers<{ url: string; pid?: number }>();
  void (async () => {
    const decoder = new TextDecoder();
    let text = "";
    let settled = false;
    for await (const chunk of proc.stdout) {
      text += decoder.decode(chunk, { stream: true });
      let end = text.indexOf("\n");
      while (end >= 0) {
        const line = lineOf(text.slice(0, end).trim());
        text = text.slice(end + 1);
        end = text.indexOf("\n");
        const start = startOf(line.json);
        if (start !== undefined) {
          ran.push(start);
        }
        options.onLine?.(line);
        if (!settled) {
          const url = ready(line);
          if (url !== undefined) {
            settled = true;
            const pid = line.json?.pid;
            started.resolve({
              url,
              pid:
                typeof pid === "number" && Number.isInteger(pid)
                  ? pid
                  : undefined,
            });
          }
        }
      }
    }
    started.reject(
      new Error(
        `the ${label} executor ended before it said where it listens${output === "" ? "" : `: ${output.slice(-2_000)}`}`,
      ),
    );
  })();
  const readyMs = options.readyTimeoutMs ?? 20_000;
  const timer = setTimeout(
    () =>
      started.reject(
        new Error(
          `the ${label} executor did not say where it listens within ${readyMs} ms`,
        ),
      ),
    readyMs,
  );
  // With coreutils' `timeout` in front, the executor is its child: freeze and
  // kill it, not the wrapper, which cannot forward SIGSTOP.
  let url: string;
  let reported: number | undefined;
  try {
    ({ url, pid: reported } = await started.promise);
  } catch (error) {
    proc.kill("SIGKILL");
    throw error;
  } finally {
    clearTimeout(timer);
  }
  const custom = options.signal;
  const pid =
    custom === undefined
      ? (reported ??
        (TIMEOUT_BIN === null ? proc.pid : await childOf(proc.pid)))
      : proc.pid;
  /** Sends one control signal, through `options.signal` when given. */
  const send = async (
    signal: "SIGSTOP" | "SIGCONT" | "SIGTERM" | "SIGKILL",
  ): Promise<void> => {
    if (custom !== undefined) {
      await custom(signal);
      return;
    }
    try {
      process.kill(pid, signal);
    } catch {
      // Already gone.
    }
  };
  alive.add(pid);
  const exited = proc.exited.then((code) => {
    alive.delete(pid);
    return proc.signalCode === null && code < 128 ? code : null;
  });
  return {
    url,
    pid,
    ran,
    get output() {
      return output;
    },
    exited,
    freeze: async () => await send("SIGSTOP"),
    thaw: async () => await send("SIGCONT"),
    stop: async () => await send("SIGTERM"),
    kill: async () => {
      if (proc.exitCode === null && proc.signalCode === null) {
        await send("SIGCONT");
        await send("SIGKILL");
        proc.kill("SIGKILL");
      }
      await proc.exited;
      alive.delete(pid);
    },
  };
}

/** The one child of `parent` (the command `timeout` runs), or `parent` when it has none. */
async function childOf(parent: number): Promise<number> {
  try {
    const text = await Bun.file(
      `/proc/${parent}/task/${parent}/children`,
    ).text();
    const child = Number.parseInt(text.trim().split(/\s+/)[0] ?? "", 10);
    return Number.isInteger(child) && child > 0 ? child : parent;
  } catch {
    return parent;
  }
}
