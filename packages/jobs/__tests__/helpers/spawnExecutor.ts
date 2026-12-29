import type { SpawnedExecutor } from "../../lib/remote/testing/spawn";
import process from "node:process";
import { spawnExecutor as spawnProcess } from "../../lib/remote/testing/spawn";
import { SECRET } from "./remoteExecutor";

/**
 * A remote executor in a real, separate process, which a test can freeze
 * with SIGSTOP, thaw with SIGCONT, stop with SIGTERM or kill: the
 * frozen-executor case, where the process still holds its port and its
 * connections but answers nothing, which no executor in the test's own
 * process can stand in for; and any executor written in another language.
 *
 * It runs on the kit's `spawnExecutor` (`lib/remote/testing/spawn.ts`),
 * which bounds its life with coreutils' `timeout` where it exists, kills
 * every one still alive when the test process exits, keeps its stderr in
 * `output` and passes it on. In a container (`container` in the spec) the
 * command is `docker run`, its life bounded inside by a POSIX `sh` watchdog,
 * and the kit's `signal` hook sends each signal through the `docker` CLI.
 *
 * The process's side of the contract, whatever its language: it reads its
 * configuration from the `EXECUTOR_*` variables, and writes one JSON line on
 * standard output when it listens, `{"listening":"<url>","pid":<pid>}`, and
 * one each time a job starts, `{"ran":"<name>","job":"<id>","attempt":<n>,"at":<ms>}`.
 * Other lines are ignored.
 */
export type { SpawnedExecutor } from "../../lib/remote/testing/spawn";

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
async function docker(...args: string[]): Promise<void> {
  const proc = Bun.spawn(["docker", ...args], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
  await proc.exited;
}

/** The `docker` command that delivers each control signal to a container. */
const DOCKER_SIGNAL = {
  SIGSTOP: ["pause"],
  SIGCONT: ["unpause"],
  SIGTERM: ["kill", "--signal", "TERM"],
  SIGKILL: ["kill"],
} as const;

const FIXTURE = new URL(
  "../fixtures/processes/remote-executor.ts",
  import.meta.url,
).pathname;

/** The longest a spawned executor lives, in seconds. */
const MAX_LIFETIME_S = 300;
/**
 * How much longer the `docker` client may live than the container's
 * watchdog lets the executor, in seconds: the watchdog ends the container
 * first, and the client exits with it.
 */
const CLIENT_GRACE_S = 30;
/** Containers still running, killed when the test process exits. */
const aliveContainers = new Set<string>();
/** Numbers the containers this process starts. */
let containerSeq = 0;
let reaping = false;

/** Kills every container still running, at the test process's exit. */
function reapAtExit(): void {
  if (reaping) {
    return;
  }
  reaping = true;
  process.once("exit", () => {
    for (const name of aliveContainers) {
      Bun.spawnSync(["docker", "unpause", name], {
        stdout: "ignore",
        stderr: "ignore",
      });
      Bun.spawnSync(["docker", "kill", name], {
        stdout: "ignore",
        stderr: "ignore",
      });
    }
  });
}

/**
 * Starts an external executor and resolves once it says it listens, on the
 * kit's `spawnExecutor` either way. On the host, signals go to the pid its
 * `listening` line names, the executor itself, not the `timeout` wrapper
 * around it. In a container the command is `docker run` with the
 * {@link LIFETIME_WATCHDOG} inside, and the signals go to the container by
 * name through the `docker` CLI (its `listening` pid is the container's own
 * namespace's, so never a host pid).
 */
export async function spawnExternalExecutor(
  spec: ExternalExecutorSpec,
): Promise<SpawnedExecutor> {
  if (spec.container === undefined) {
    return await spawnProcess({
      label: spec.label,
      command: spec.command,
      cwd: spec.cwd,
      env: spec.env,
      readyTimeoutMs: spec.readyTimeoutMs,
      maxLifetimeMs: MAX_LIFETIME_S * 1000,
    });
  }
  reapAtExit();
  const container = `bunjobs-executor-${process.pid}-${(containerSeq += 1)}`;
  aliveContainers.add(container);
  let spawned: SpawnedExecutor;
  try {
    spawned = await spawnProcess({
      label: spec.label,
      command: containerCommand(spec, spec.command, {
        name: container,
        lifetimeS: MAX_LIFETIME_S,
      }),
      cwd: spec.cwd,
      env: spec.env,
      readyTimeoutMs: spec.readyTimeoutMs,
      maxLifetimeMs: (MAX_LIFETIME_S + CLIENT_GRACE_S) * 1000,
      signal: async (signal) => {
        await docker(...DOCKER_SIGNAL[signal], container);
      },
    });
  } catch (error) {
    // It never listened: the kit killed the client, which leaves the container.
    await docker("kill", container);
    aliveContainers.delete(container);
    throw error;
  }
  void spawned.exited.then(() => aliveContainers.delete(container));
  return spawned;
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
