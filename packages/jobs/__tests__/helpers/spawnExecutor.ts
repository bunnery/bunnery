import type { Subprocess } from "bun";
import process from "node:process";
import { SECRET } from "./remoteExecutor";

/**
 * A remote executor in a real, separate `bun` process
 * (`fixtures/processes/remote-executor.ts`), which a test can freeze with
 * SIGSTOP, thaw with SIGCONT, or kill: the frozen-executor case, where the
 * process still holds its port and its connections but answers nothing,
 * which no executor in the test's own process can stand in for.
 *
 * A run cut short (a `timeout` on `bun test`) must not leave a stopped
 * process behind: where coreutils' `timeout` exists, the executor runs under
 * it and is killed after `MAX_LIFETIME_S` whatever its state, and every one
 * still alive is killed when the test process exits. Its stderr is piped
 * and passed on, so a leftover never holds the caller's output open.
 */
export interface SpawnedExecutor {
  /** The executor's URL, mount path included: what a worker's `url` names. */
  readonly url: string;
  /** The executor's own process id: the one frozen, thawed and killed. */
  readonly pid: number;
  /** The jobs it has started, in order: one entry per start, from its own report. */
  readonly ran: readonly {
    ran: string;
    job: string;
    attempt: number;
    /** When it started, in ms since the epoch (one clock: the same machine). */
    at: number;
  }[];
  /** Stops the process where it is (SIGSTOP): its sockets stay open and silent. */
  freeze: () => void;
  /** Lets a frozen process run on (SIGCONT). */
  thaw: () => void;
  /** Kills it (SIGKILL), thawed first, and waits for it to exit. */
  kill: () => Promise<void>;
}

const FIXTURE = new URL(
  "../fixtures/processes/remote-executor.ts",
  import.meta.url,
).pathname;

/** The longest a spawned executor lives, in seconds, where `timeout` exists. */
const MAX_LIFETIME_S = 300;
/** The coreutils `timeout` that bounds an executor's life, when there is one. */
const TIMEOUT_BIN = Bun.which("timeout");
/** Executors still alive, killed when the test process exits. */
const alive = new Set<number>();
let reaping = false;

/** Kills every executor still alive, at the test process's exit. */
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

/**
 * Starts the executor process and resolves once it listens. `name` is what
 * its jobs answer `{ by }` with; `heartbeatMs` its heartbeat interval
 * (default 1 s).
 */
export async function spawnExecutor(
  options: { name?: string; heartbeatMs?: number; secret?: string } = {},
): Promise<SpawnedExecutor> {
  reapAtExit();
  const command =
    TIMEOUT_BIN === null
      ? [process.execPath, FIXTURE]
      : [
          TIMEOUT_BIN,
          "-s",
          "KILL",
          String(MAX_LIFETIME_S),
          process.execPath,
          FIXTURE,
        ];
  const proc: Subprocess<"ignore", "pipe", "pipe"> = Bun.spawn(command, {
    env: {
      ...process.env,
      EXECUTOR_SECRET: options.secret ?? SECRET,
      EXECUTOR_NAME: options.name ?? "spawned",
      EXECUTOR_HEARTBEAT_MS: String(options.heartbeatMs ?? 1_000),
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  void (async () => {
    for await (const chunk of proc.stderr) {
      process.stderr.write(chunk);
    }
  })();
  const ran: { ran: string; job: string; attempt: number; at: number }[] = [];
  let listening: (url: string, pid: number) => void = () => {};
  let failed: (error: Error) => void = () => {};
  const started = new Promise<{ url: string; pid: number }>(
    (resolve, reject) => {
      listening = (url, pid) => resolve({ url, pid });
      failed = reject;
    },
  );
  void (async () => {
    const decoder = new TextDecoder();
    let text = "";
    for await (const chunk of proc.stdout) {
      text += decoder.decode(chunk, { stream: true });
      let end = text.indexOf("\n");
      while (end >= 0) {
        const line = text.slice(0, end).trim();
        text = text.slice(end + 1);
        end = text.indexOf("\n");
        if (!line.startsWith("{")) {
          continue;
        }
        const parsed = JSON.parse(line) as {
          listening?: string;
          pid?: number;
          ran?: string;
          job?: string;
          attempt?: number;
          at?: number;
        };
        if (parsed.listening !== undefined) {
          listening(parsed.listening, parsed.pid ?? proc.pid);
        } else if (parsed.ran !== undefined) {
          ran.push({
            ran: parsed.ran,
            job: parsed.job ?? "",
            attempt: parsed.attempt ?? 0,
            at: parsed.at ?? Date.now(),
          });
        }
      }
    }
    failed(new Error("the executor process ended before it listened"));
  })();
  const timeout = setTimeout(
    () => failed(new Error("the executor process did not listen within 20 s")),
    20_000,
  );
  let url: string;
  let pid: number;
  try {
    ({ url, pid } = await started);
  } catch (error) {
    proc.kill("SIGKILL");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
  alive.add(pid);
  return {
    url,
    pid,
    ran,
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
