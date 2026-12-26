import type { Subprocess } from "bun";
import process from "node:process";
import { SECRET } from "./remoteExecutor";

/**
 * A remote executor in a real, separate process, which a test can freeze
 * with SIGSTOP, thaw with SIGCONT, stop with SIGTERM or kill: the
 * frozen-executor case, where the process still holds its port and its
 * connections but answers nothing, which no executor in the test's own
 * process can stand in for; and any executor written in another language.
 *
 * A run cut short (a `timeout` on `bun test`) must not leave a stopped
 * process behind: where coreutils' `timeout` exists, the executor runs under
 * it and is killed after `MAX_LIFETIME_S` whatever its state, and every one
 * still alive is killed when the test process exits. Its stderr is piped,
 * kept in `output` and passed on, so a leftover never holds the caller's
 * output open.
 *
 * The process's side of the contract, whatever its language: it reads its
 * configuration from the `EXECUTOR_*` variables, and writes one JSON line on
 * standard output when it listens, `{"listening":"<url>","pid":<pid>}`, and
 * one each time a job starts, `{"ran":"<name>","job":"<id>","attempt":<n>,"at":<ms>}`.
 * Other lines are ignored.
 */
export interface SpawnedExecutor {
  /** The executor's URL, mount path included: what a worker's `url` names. */
  readonly url: string;
  /** The executor's own process id, from its `listening` line: the one signalled; in a container, the `docker` client's. */
  readonly pid: number;
  /** The jobs it has started, in order: one entry per start, from its own report. */
  readonly ran: readonly {
    ran: string;
    job: string;
    attempt: number;
    /** When it started, in ms since the epoch (one clock: the same machine). */
    at: number;
  }[];
  /** Everything it wrote on stderr so far (the last 64 KiB), for a failure's message. */
  readonly output: string;
  /** Settles with its exit code, or `null` when a signal ended it. */
  readonly exited: Promise<number | null>;
  /** Stops the process where it is (SIGSTOP): its sockets stay open and silent. */
  freeze: () => void;
  /** Lets a frozen process run on (SIGCONT). */
  thaw: () => void;
  /** Asks it to stop (SIGTERM), as a platform's stop does; returns at once. */
  stop: () => void;
  /** Kills it (SIGKILL), thawed first, and waits for it to exit. */
  kill: () => Promise<void>;
}

/** How to start one external executor: any language, any command. */
export interface ExternalExecutorSpec {
  /** What reports call it: `"bun"`, `"rust"`, `"python"`. */
  label: string;
  /** The command and its arguments. */
  command: readonly string[];
  /** Its working directory. Default: the test's. */
  cwd?: string;
  /** Added to the environment: the `EXECUTOR_*` variables go here. */
  env?: Record<string, string>;
  /** How long it may take to print its `listening` line, in ms. Default 20 s. */
  readyTimeoutMs?: number;
  /**
   * Runs `command` in a container instead of on the host, for a language
   * whose toolchain is not installed: `cwd` is mounted at `/work`, the
   * network is the host's, and the signals go through the `docker` CLI
   * (`docker pause` freezes it, as SIGSTOP would).
   */
  container?: ContainerSpec;
}

/** A container to run an executor's commands in. */
export interface ContainerSpec {
  /** The image, by tag: `golang:1.27`. */
  image: string;
  /** Variables set inside it, beside the spec's `env` (which pass through by name). */
  env?: Record<string, string>;
  /** More bind mounts, each `<host path>:<container path>`. */
  mounts?: string[];
}

/** The label on every container this helper starts, to find a leftover: `docker ps -f label=…`. */
export const CONTAINER_LABEL = "bunnery.executor=test";

/**
 * Runs `"$@"` in a container for at most `$1` seconds, with POSIX `sh` alone.
 * The command is the shell's child: a SIGTERM reaches it alone (a wrapper
 * script that turns it into something else is not bypassed), and the
 * container's status is the command's own. Its stdin is kept, which a
 * non-interactive shell would otherwise replace with /dev/null for a
 * background command. This replaced coreutils' `timeout --foreground`:
 * uutils' `timeout` (0.10.0, in `gradle:jdk17`) exits 143 on a SIGTERM
 * whatever the command's status, where GNU's passes the status on.
 */
export const LIFETIME_WATCHDOG = [
  "lifetime=$1",
  "shift",
  "exec 3<&0",
  '"$@" 0<&3 3<&- &',
  "child=$!",
  "exec 3<&-",
  "trap 'kill -TERM \"$child\" 2>/dev/null' TERM",
  '( sleep "$lifetime"; kill -KILL "$child" 2>/dev/null ) &',
  "watchdog=$!",
  "status=0",
  // A trap interrupts `wait` (status above 128): wait again until the command is gone.
  'while kill -0 "$child" 2>/dev/null; do wait "$child"; status=$?; done',
  'kill "$watchdog" 2>/dev/null',
  'exit "$status"',
].join("\n");

/**
 * The `docker run` command that runs `command` in the spec's container. It
 * runs as the caller's user, so what a build writes in the mounted folder is
 * the caller's; the spec's `env` is passed by name, never on the command
 * line, so a secret does not show in `ps`. With `lifetimeS`, a watchdog in
 * POSIX `sh` inside the container bounds its life (`LIFETIME_WATCHDOG`),
 * since killing the `docker` client would leave the container running.
 */
export function containerCommand(
  spec: Pick<ExternalExecutorSpec, "cwd" | "env" | "container">,
  command: readonly string[],
  options: { name?: string; stdin?: boolean; lifetimeS?: number } = {},
): string[] {
  const container = spec.container!;
  return [
    "docker",
    "run",
    "--rm",
    "--init",
    "--network",
    "host",
    ...(options.stdin === true ? ["-i"] : []),
    ...(options.name === undefined
      ? []
      : ["--name", options.name, "--label", CONTAINER_LABEL]),
    "--user",
    `${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0}`,
    "-v",
    `${spec.cwd ?? process.cwd()}:/work`,
    "-w",
    "/work",
    ...(container.mounts ?? []).flatMap((mount) => ["-v", mount]),
    ...Object.keys(spec.env ?? {}).flatMap((name) => ["-e", name]),
    ...Object.entries(container.env ?? {}).flatMap(([name, value]) => [
      "-e",
      `${name}=${value}`,
    ]),
    container.image,
    ...(options.lifetimeS === undefined
      ? []
      : ["sh", "-c", LIFETIME_WATCHDOG, "sh", String(options.lifetimeS)]),
    ...command,
  ];
}

/** Runs a `docker` command to its end, ignoring its output and its failure. */
function docker(...args: string[]): void {
  Bun.spawnSync(["docker", ...args], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
}

const FIXTURE = new URL(
  "../fixtures/processes/remote-executor.ts",
  import.meta.url,
).pathname;

/** The longest a spawned executor lives, in seconds, where `timeout` exists. */
const MAX_LIFETIME_S = 300;
/** The coreutils `timeout` that bounds an executor's life, when there is one. */
const TIMEOUT_BIN = Bun.which("timeout");
/** The most stderr kept per executor, in characters. */
const MAX_OUTPUT = 64 * 1024;
/** Executors still alive, killed when the test process exits. */
const alive = new Set<number>();
/** Containers still running, killed when the test process exits. */
const aliveContainers = new Set<string>();
/** Numbers the containers this process starts. */
let containerSeq = 0;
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
    for (const name of aliveContainers) {
      docker("unpause", name);
      docker("kill", name);
    }
  });
}

/**
 * Starts an external executor and resolves once it says it listens. Signals
 * go to the pid its `listening` line names, the executor itself, not the
 * `timeout` wrapper around it.
 */
export async function spawnExternalExecutor(
  spec: ExternalExecutorSpec,
): Promise<SpawnedExecutor> {
  reapAtExit();
  const container =
    spec.container === undefined
      ? undefined
      : `bunjobs-executor-${process.pid}-${(containerSeq += 1)}`;
  const command =
    container !== undefined
      ? containerCommand(spec, spec.command, {
          name: container,
          lifetimeS: MAX_LIFETIME_S,
        })
      : TIMEOUT_BIN === null
        ? [...spec.command]
        : [TIMEOUT_BIN, "-s", "KILL", String(MAX_LIFETIME_S), ...spec.command];
  if (container !== undefined) {
    aliveContainers.add(container);
  }
  const proc: Subprocess<"ignore", "pipe", "pipe"> = Bun.spawn(command, {
    cwd: spec.cwd,
    env: { ...process.env, ...spec.env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  let output = "";
  void (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of proc.stderr) {
      process.stderr.write(chunk);
      output = (output + decoder.decode(chunk, { stream: true })).slice(
        -MAX_OUTPUT,
      );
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
        let parsed: {
          listening?: string;
          pid?: number;
          ran?: string;
          job?: string;
          attempt?: number;
          at?: number;
        };
        try {
          parsed = JSON.parse(line);
        } catch {
          continue;
        }
        if (parsed.listening !== undefined) {
          // A container's pid is its own namespace's: signal the client.
          listening(
            parsed.listening,
            container === undefined ? (parsed.pid ?? proc.pid) : proc.pid,
          );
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
    failed(
      new Error(
        `the ${spec.label} executor ended before it listened${output === "" ? "" : `: ${output.slice(-2_000)}`}`,
      ),
    );
  })();
  const readyMs = spec.readyTimeoutMs ?? 20_000;
  const timeout = setTimeout(
    () =>
      failed(
        new Error(
          `the ${spec.label} executor did not listen within ${readyMs} ms`,
        ),
      ),
    readyMs,
  );
  let url: string;
  let pid: number;
  try {
    ({ url, pid } = await started);
  } catch (error) {
    if (container !== undefined) {
      docker("kill", container);
      aliveContainers.delete(container);
    }
    proc.kill("SIGKILL");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
  if (container === undefined) {
    alive.add(pid);
  }
  const exited = proc.exited.then((code) => {
    alive.delete(pid);
    if (container !== undefined) {
      aliveContainers.delete(container);
    }
    return proc.signalCode === null ? code : null;
  });
  if (container !== undefined) {
    return {
      url,
      pid,
      ran,
      get output() {
        return output;
      },
      exited,
      freeze: () => docker("pause", container),
      thaw: () => docker("unpause", container),
      stop: () => docker("kill", "--signal", "TERM", container),
      kill: async () => {
        if (proc.exitCode === null && proc.signalCode === null) {
          docker("unpause", container);
          docker("kill", container);
        }
        await proc.exited;
        aliveContainers.delete(container);
      },
    };
  }
  return {
    url,
    pid,
    ran,
    get output() {
      return output;
    },
    exited,
    freeze: () => process.kill(pid, "SIGSTOP"),
    thaw: () => process.kill(pid, "SIGCONT"),
    stop: () => {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // Already gone.
      }
    },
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

/**
 * Starts the TypeScript executor fixture (`fixtures/processes/remote-executor.ts`)
 * in a `bun` process and resolves once it listens. `name` is what its jobs
 * answer `{ by }` with; `heartbeatMs` its heartbeat interval (default 1 s).
 */
export function spawnExecutor(
  options: { name?: string; heartbeatMs?: number; secret?: string } = {},
): Promise<SpawnedExecutor> {
  return spawnExternalExecutor({
    label: "bun",
    command: [process.execPath, FIXTURE],
    env: {
      EXECUTOR_SECRET: options.secret ?? SECRET,
      EXECUTOR_NAME: options.name ?? "spawned",
      EXECUTOR_HEARTBEAT_MS: String(options.heartbeatMs ?? 1_000),
    },
  });
}
