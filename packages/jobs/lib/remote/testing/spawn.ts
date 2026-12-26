import type { Subprocess } from "bun";
import process from "node:process";

/**
 * Runs an executor as a separate process, in any language, for a test: it
 * starts the command, waits for it to say where it listens, and can freeze
 * it (SIGSTOP: its port and connections stay open and silent), thaw it, or
 * kill it. A run cut short must not leave a frozen process behind, so the
 * process lives at most `maxLifetimeMs` where coreutils' `timeout` exists,
 * and every one still alive is killed when the calling process exits.
 */

/** A line the process printed, parsed when it is a JSON object. */
export interface ExecutorLine {
  /** The line, without its end. */
  readonly text: string;
  /** The line parsed, when it is a JSON object; otherwise undefined. */
  readonly json?: Record<string, unknown>;
}

/** Options for {@link spawnExecutor}. */
export interface SpawnExecutorOptions {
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
  /** Stops it where it is (SIGSTOP). */
  freeze: () => void;
  /** Lets a frozen process run on (SIGCONT). */
  thaw: () => void;
  /** Kills it (SIGKILL), thawed first, and waits for it to exit. */
  kill: () => Promise<void>;
}

/** Reads `{"listening": url}`. */
function listeningLine(line: ExecutorLine): string | undefined {
  const url = line.json?.listening;
  return typeof url === "string" ? url : undefined;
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
      const json: unknown = JSON.parse(text);
      if (typeof json === "object" && json !== null && !Array.isArray(json)) {
        return { text, json: json as Record<string, unknown> };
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
  void (async () => {
    for await (const chunk of proc.stderr) {
      process.stderr.write(chunk);
    }
  })();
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
        `the executor process ${options.command[0]} ended before it said where it listens`,
      ),
    );
  })();
  const readyMs = options.readyTimeoutMs ?? 20_000;
  const timer = setTimeout(
    () =>
      started.reject(
        new Error(
          `the executor process ${options.command[0]} did not say where it listens within ${readyMs} ms`,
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
  const pid =
    reported ?? (TIMEOUT_BIN === null ? proc.pid : await childOf(proc.pid));
  alive.add(pid);
  return {
    url,
    pid,
    freeze: () => process.kill(pid, "SIGSTOP"),
    thaw: () => process.kill(pid, "SIGCONT"),
    kill: async () => {
      if (proc.exitCode === null && proc.signalCode === null) {
        try {
          process.kill(pid, "SIGCONT");
          process.kill(pid, "SIGKILL");
        } catch {
          // It ended on its own.
        }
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
