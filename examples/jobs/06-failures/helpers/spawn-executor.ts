/**
 * Starts `remote-executor-process.ts` as a separate `bun` process and hands
 * back what the two frozen-executor examples need: its URL, the jobs it
 * started, and `freeze` (`SIGSTOP`), `thaw` (`SIGCONT`) and `kill`.
 *
 * A process stopped with `SIGSTOP` is not ended by the parent exiting, so
 * every executor still alive is thawed and killed when this process exits,
 * even when an example fails half-way.
 */
import process from "node:process";

/** An executor running in its own process. */
export interface SpawnedExecutor {
  /** The executor's URL, `/jobs` included: what a remote worker's `url` names. */
  readonly url: string;
  /** Each start of a job there, in order: its id and attempt number. */
  readonly ran: readonly { ran: string; attempt: number }[];
  /** Stops the process where it is: its sockets stay open, and silent. */
  freeze: () => void;
  /** Lets a frozen process run on. */
  thaw: () => void;
  /** Kills it, thawed first, and waits for it to exit. */
  kill: () => Promise<void>;
}

/** Executors still alive, killed when this process exits. */
const alive = new Set<number>();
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

/**
 * Starts an executor named `name` whose streamed answers carry a heartbeat
 * every `heartbeatMs`, and resolves once it listens.
 */
export async function spawnExecutor(options: {
  /** What its jobs answer `{ by }` with. */
  name: string;
  /** The shared secret, at least 32 bytes. */
  secret: string;
  /** Its heartbeat interval, in ms. Default 1000. */
  heartbeatMs?: number;
}): Promise<SpawnedExecutor> {
  const child = Bun.spawn(
    [
      process.execPath,
      new URL("./remote-executor-process.ts", import.meta.url).pathname,
    ],
    {
      env: {
        ...process.env,
        EXECUTOR_SECRET: options.secret,
        EXECUTOR_NAME: options.name,
        EXECUTOR_HEARTBEAT_MS: String(options.heartbeatMs ?? 1_000),
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "inherit",
    },
  );
  alive.add(child.pid);
  const ran: { ran: string; attempt: number }[] = [];
  const {
    promise: listening,
    resolve,
    reject,
  } = Promise.withResolvers<string>();
  void (async () => {
    const decoder = new TextDecoder();
    let text = "";
    for await (const chunk of child.stdout) {
      text += decoder.decode(chunk, { stream: true });
      for (let end = text.indexOf("\n"); end >= 0; end = text.indexOf("\n")) {
        const line = text.slice(0, end).trim();
        text = text.slice(end + 1);
        if (!line.startsWith("{")) {
          continue;
        }
        const parsed = JSON.parse(line) as {
          listening?: string;
          ran?: string;
          attempt?: number;
        };
        if (parsed.listening !== undefined) {
          resolve(parsed.listening);
        } else if (parsed.ran !== undefined) {
          ran.push({ ran: parsed.ran, attempt: parsed.attempt ?? 0 });
        }
      }
    }
    reject(new Error(`executor ${options.name} ended before it listened`));
  })();
  const timer = setTimeout(
    () => reject(new Error(`executor ${options.name} did not listen in 20 s`)),
    20_000,
  );
  const url = await listening.finally(() => clearTimeout(timer));
  const signal = (name: "SIGSTOP" | "SIGCONT") => process.kill(child.pid, name);
  return {
    url,
    ran,
    freeze: () => signal("SIGSTOP"),
    thaw: () => signal("SIGCONT"),
    kill: async () => {
      if (child.exitCode === null && child.signalCode === null) {
        signal("SIGCONT");
        child.kill("SIGKILL");
      }
      await child.exited;
      alive.delete(child.pid);
    },
  };
}
