/**
 * `sshSystemdRun`: a summoned unit is a transient systemd user service on a
 * host the user already has, started over SSH with `systemd-run --user`.
 */
import type {
  ComputeProvider,
  ProviderCallContext,
  ProviderCheck,
  StandardSchemaV1,
  SummonCapabilities,
  SummonFacet,
  SummonRequest,
  SummonResult,
  UnitStatus,
} from "../../provider/index";
import type { SshFailure, UnitProperties } from "./remote";
import { toStandardSchema } from "@bunnery/common";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import process from "node:process";
import {
  COMPUTE_PROVIDER_API,
  ConfigError,
  defineComputeProvider,
  ProviderError,
} from "../../provider/index";
import { readAny, readEach, readField, readText } from "./read";
import {
  hostIndex,
  isAlreadyLoaded,
  KEY_CHARSET,
  KEY_MAX_LENGTH,
  knownHostsName,
  parseShow,
  shellJoin,
  sshFailure,
  sshOptions,
  UNIT_BODY,
  UNIT_PREFIX,
  unitName,
} from "./remote";

/** One host `sshSystemdRun` starts units on. */
interface SshHostOptions {
  /** The host name or address `ssh` connects to. */
  host: string;
  /** The SSH port. Defaults to `22`. */
  port?: number;
  /**
   * The host's public key, as `ssh-keyscan` prints it without the host
   * name (`"ssh-ed25519 AAAAC3Nz…"`), or several, one per key type. It is
   * written to a known-hosts file the provider owns, and a host whose key
   * differs is refused: the key is never learned on first use.
   */
  hostKey: string | readonly string[];
}

/** What `sshSystemdRun` takes. */
export interface SshSystemdRunOptions {
  /**
   * The hosts to start units on, at least one. An attempt goes to the host
   * a hash of its dedupe key picks, so a retried attempt goes to the same
   * host and finds its own unit there.
   */
  hosts: readonly SshHostOptions[];
  /** The user to log in as, whose systemd user manager runs the units. Needs lingering on. */
  user: string;
  /**
   * The private key's path on this machine, passed to `ssh -i` with
   * `IdentitiesOnly=yes`. The provider never reads the key.
   */
  identityFile: string;
  /**
   * Bun's absolute path on the hosts, e.g. `"/usr/local/bin/bun"`. A user
   * manager does not read the login shell's profile, so `PATH` cannot be
   * relied on.
   */
  bun: string;
  /** The worker file's absolute path on the hosts, which calls `runSummoned(worker)`. */
  entry: string;
  /** The units' working directory on the hosts, absolute. Defaults to the user manager's (the home directory). */
  workingDirectory?: string;
  /**
   * Reuses one SSH connection per host for a minute (`ControlMaster`), so a
   * second call skips the handshake. POSIX only. Defaults to `false`.
   */
  multiplex?: boolean;
  /** The `ssh` client to run. Defaults to the `ssh` on `PATH`; missing, the provider refuses to build. */
  ssh?: string;
  /**
   * How long a unit may take from the call to its first report, in ms:
   * the SSH handshake, Bun's start and the driver's connection. Defaults to
   * `60_000`.
   */
  bootBudget?: number;
  /**
   * Whether the key is restricted to the shipped `bun-jobs-summon.sh` as
   * its forced command. That script refuses a quote, a backslash, `$`, `%`,
   * `{` or `}` in what a summon sends, so with this on, a policy whose env,
   * description or arguments it would refuse is refused first: with a
   * `ConfigError` when the controller is built, and a `misconfigured`
   * `ProviderError` on a summon, each naming the word and the characters
   * allowed. Off, any value is sent, quoted. Defaults to `false`.
   */
  forcedCommand?: boolean;
}

/** One host, validated. */
interface SshHost {
  /** The host name or address. */
  host: string;
  /** The SSH port. */
  port: number;
  /** Its public keys. */
  hostKeys: readonly string[];
}

/** `sshSystemdRun`'s validated config. */
export interface SshSystemdRunConfig {
  /** The hosts, in the order given. */
  hosts: readonly SshHost[];
  /** The login user. */
  user: string;
  /** The private key's path. */
  identityFile: string;
  /** Bun's absolute path on the hosts. */
  bun: string;
  /** The worker file's absolute path on the hosts. */
  entry: string;
  /** The units' working directory, when given. */
  workingDirectory: string | undefined;
  /** Whether connections are reused. */
  multiplex: boolean;
  /** The `ssh` client to run, when given. */
  ssh: string | undefined;
  /** The boot budget, in ms. */
  bootBudgetMs: number;
  /** Whether summons are checked against the forced command's character sets. */
  forcedCommand: boolean;
}

/** The label errors carry. */
const LABEL = "sshSystemdRun";

/** How long a unit is given to stop after `SIGTERM`, in ms: systemd's `TimeoutStopSec`. */
const GRACE_MS = 10_000;

/**
 * The wait before a call after `sshd` dropped the connection before its
 * handshake, in ms. That is what `sshd` does past `MaxStartups` (by default
 * 10 unauthenticated connections, then a rising share refused): those
 * connections last a handshake, which `ConnectTimeout=10` bounds, so one
 * timeout later the host has room again.
 */
export const DROPPED_RETRY_MS = 10_000;

/** A user name `ssh` takes without a shell to read it. */
const USER = /^[a-z_][\w.-]{0,31}$/i;

/** A host name or address, IPv6 included, with nothing a command line would read. */
const HOST = /^[\w.:-]{1,253}$/;

/** A public key: its type, its base64 body, and an optional comment. */
const HOST_KEY = /^(?:ssh-|ecdsa-|sk-)[\w@.-]+ [A-Za-z0-9+/]+={0,3}(?: \S.*)?$/;

/** A path the remote shell can be given: absolute, one line. */
function readRemotePath(value: unknown): string | undefined {
  return typeof value === "string" &&
    value.startsWith("/") &&
    !/[\0\n\r]/.test(value)
    ? value
    : undefined;
}

/** A validation issue. */
interface Issue {
  /** What is wrong. */
  message: string;
  /** Where. */
  path: (string | number)[];
}

/** Validates the hosts. */
function hostsOption(given: object, issues: Issue[]): SshHost[] {
  const hosts = readField(given, "hosts", (value) => readEach(value, readAny));
  if (hosts === undefined || hosts.length === 0) {
    issues.push({
      message: "hosts is required: at least one { host, hostKey }",
      path: ["hosts"],
    });
    return [];
  }
  const out: SshHost[] = [];
  const seen = new Set<string>();
  hosts.forEach((entry, index) => {
    if (typeof entry !== "object" || entry === null) {
      issues.push({
        message: "a host is { host, port?, hostKey }",
        path: ["hosts", index],
      });
      return;
    }
    const host = readField(entry, "host", readText);
    if (host === undefined || !HOST.test(host) || host.startsWith("-")) {
      issues.push({
        message:
          'host must be a host name or address, such as "worker-1.example.com"',
        path: ["hosts", index, "host"],
      });
      return;
    }
    const port = readField(entry, "port", readAny) ?? 22;
    if (
      typeof port !== "number" ||
      !Number.isSafeInteger(port) ||
      port < 1 ||
      port > 65_535
    ) {
      issues.push({
        message: "port must be a whole number from 1 to 65535",
        path: ["hosts", index, "port"],
      });
      return;
    }
    const hostKey = readField(entry, "hostKey", readAny);
    const keys = readEach(
      typeof hostKey === "string" ? [hostKey] : hostKey,
      readAny,
    );
    if (
      keys === undefined ||
      keys.length === 0 ||
      !keys.every(
        (key): key is string =>
          typeof key === "string" && HOST_KEY.test(key.trim()),
      )
    ) {
      issues.push({
        message:
          'hostKey is required: the host\'s public key as ssh-keyscan prints it, such as "ssh-ed25519 AAAAC3Nz…", so the host is checked and never trusted on first use',
        path: ["hosts", index, "hostKey"],
      });
      return;
    }
    const name = knownHostsName(host, port);
    if (seen.has(name)) {
      issues.push({
        message: `host ${name} is listed twice`,
        path: ["hosts", index, "host"],
      });
      return;
    }
    seen.add(name);
    out.push({ host, port, hostKeys: keys.map((key) => key.trim()) });
  });
  return out;
}

/** Validates `sshSystemdRun`'s options. */
function validate(
  input: unknown,
): { value: SshSystemdRunConfig } | { issues: Issue[] } {
  if (typeof input !== "object" || input === null) {
    return { issues: [{ message: "options are required", path: ["hosts"] }] };
  }
  const given: object = input;
  const issues: Issue[] = [];
  const hosts = hostsOption(given, issues);
  const user = readField(given, "user", readText);
  const identityFile = readField(given, "identityFile", readText);
  const bun = readField(given, "bun", readRemotePath);
  const entry = readField(given, "entry", readRemotePath);
  const givenDirectory = readField(given, "workingDirectory", readAny);
  const workingDirectory = readRemotePath(givenDirectory);
  const multiplex = readField(given, "multiplex", readAny);
  const givenSsh = readField(given, "ssh", readAny);
  const ssh =
    typeof givenSsh === "string" && isAbsolute(givenSsh) ? givenSsh : undefined;
  const forcedCommand = readField(given, "forcedCommand", readAny);
  if (user === undefined || !USER.test(user)) {
    issues.push({
      message: 'user is required: the login name, such as "jobs"',
      path: ["user"],
    });
  }
  if (identityFile === undefined || identityFile === "") {
    issues.push({
      message:
        "identityFile is required: the private key's path on this machine",
      path: ["identityFile"],
    });
  }
  if (bun === undefined) {
    issues.push({
      message:
        'bun must be an absolute path on the hosts, such as "/usr/local/bin/bun"',
      path: ["bun"],
    });
  }
  if (entry === undefined) {
    issues.push({
      message:
        'entry must be an absolute path on the hosts, such as "/srv/app/worker.ts"',
      path: ["entry"],
    });
  }
  if (givenDirectory !== undefined && workingDirectory === undefined) {
    issues.push({
      message: "workingDirectory must be an absolute path on the hosts",
      path: ["workingDirectory"],
    });
  }
  if (forcedCommand !== undefined && typeof forcedCommand !== "boolean") {
    issues.push({
      message: "forcedCommand must be a boolean",
      path: ["forcedCommand"],
    });
  }
  if (multiplex !== undefined && typeof multiplex !== "boolean") {
    issues.push({
      message: "multiplex must be a boolean",
      path: ["multiplex"],
    });
  }
  if (givenSsh !== undefined && ssh === undefined) {
    issues.push({
      message: "ssh must be the absolute path of an ssh client",
      path: ["ssh"],
    });
  }
  const givenBudget = readField(given, "bootBudget", readAny) ?? 60_000;
  const budget =
    typeof givenBudget === "number" &&
    Number.isSafeInteger(givenBudget) &&
    givenBudget >= 1_000 &&
    givenBudget <= 86_400_000
      ? givenBudget
      : undefined;
  if (budget === undefined) {
    issues.push({
      message: "bootBudget must be a whole number of ms from 1000 to 86400000",
      path: ["bootBudget"],
    });
  }
  if (
    issues.length > 0 ||
    user === undefined ||
    identityFile === undefined ||
    bun === undefined ||
    entry === undefined ||
    budget === undefined
  ) {
    return { issues };
  }
  return {
    value: {
      hosts,
      user,
      identityFile,
      bun,
      entry,
      workingDirectory,
      multiplex: multiplex === true,
      ssh,
      bootBudgetMs: budget,
      forcedCommand: forcedCommand === true,
    },
  };
}

/** The config schema `sshSystemdRun` declares. */
const sshSystemdRunSchema: StandardSchemaV1<
  SshSystemdRunOptions,
  SshSystemdRunConfig
> = toStandardSchema<SshSystemdRunOptions, SshSystemdRunConfig>(validate, {
  vendor: "bun-jobs",
});

/** What one `ssh` call answered. */
interface SshAnswer {
  /** Its exit status: the remote command's, or 255 when `ssh` failed. */
  code: number;
  /** The remote command's standard output. */
  stdout: string;
  /** Standard error: `ssh`'s own messages and the remote command's. */
  stderr: string;
}

/** The longest stderr an error message quotes. */
const STDERR_MAX = 300;

/** The last lines of stderr, one line, short, for a message. */
function tail(stderr: string): string {
  const text = stderr
    .split("\n")
    .map((line) => line.trim())
    .filter(
      (line) => line !== "" && !line.startsWith("Warning: Permanently added"),
    )
    .join("; ");
  return text.length > STDERR_MAX ? `…${text.slice(-STDERR_MAX)}` : text;
}

/** The error for an `ssh` that failed before the remote command ran. */
function sshError(host: SshHost, stderr: string): ProviderError {
  const where = knownHostsName(host.host, host.port);
  const kind: SshFailure = sshFailure(stderr);
  const said = tail(stderr);
  switch (kind) {
    case "auth":
      return new ProviderError(
        `${LABEL}: ${where} refused the key: ${said}`,
        "auth",
        { platformCode: "permission-denied" },
      );
    case "host-key":
      return new ProviderError(
        `${LABEL}: ${where}'s host key is not the configured hostKey: ${said}`,
        "misconfigured",
        { platformCode: "host-key" },
      );
    case "resolve":
      return new ProviderError(
        `${LABEL}: ${where} does not resolve: ${said}`,
        "transient",
        { platformCode: "resolve" },
      );
    case "dropped":
      return new ProviderError(
        `${LABEL}: ${where} dropped the connection before its handshake (sshd's MaxStartups): ${said}`,
        "throttled",
        { platformCode: "dropped", retryAfterMs: DROPPED_RETRY_MS },
      );
    case "refused":
    case "timeout":
    case "other":
      return new ProviderError(
        `${LABEL}: could not reach ${where}: ${said}`,
        "transient",
        { platformCode: kind === "other" ? "ssh" : kind },
      );
  }
}

/** The private directory a provider instance keeps its known-hosts file and sockets in. */
interface Workspace {
  /** The known-hosts file. */
  knownHostsFile: string;
  /** The directory for multiplexed connections. */
  controlDir: string;
}

/**
 * Writes the known-hosts file, once, in a fresh 0700 directory of its own:
 * every configured key under its host's name, nothing else, so the check is
 * against the configuration and never `~/.ssh/known_hosts`.
 */
function workspaceFor(config: SshSystemdRunConfig): Workspace {
  const dir = mkdtempSync(join(tmpdir(), "bun-jobs-ssh-"));
  const knownHostsFile = join(dir, "known_hosts");
  const lines = config.hosts.flatMap((host) =>
    host.hostKeys.map(
      (key) => `${knownHostsName(host.host, host.port)} ${key}`,
    ),
  );
  writeFileSync(knownHostsFile, `${lines.join("\n")}\n`, { mode: 0o600 });
  return { knownHostsFile, controlDir: dir };
}

/** Each config's workspace, made on its first call. */
const WORKSPACES = new WeakMap<SshSystemdRunConfig, Workspace>();

/** The config's workspace, made once. */
function workspaceOf(config: SshSystemdRunConfig): Workspace {
  let workspace = WORKSPACES.get(config);
  if (workspace === undefined) {
    workspace = workspaceFor(config);
    WORKSPACES.set(config, workspace);
  }
  return workspace;
}

/**
 * Runs one remote command on a host with the pinned options, ending `ssh`
 * when the call is aborted. The command is one string: `ssh` hands it to
 * the remote user's shell, or to the key's forced command.
 */
async function sshRun(
  config: SshSystemdRunConfig,
  client: string,
  host: SshHost,
  command: string,
  ctx: ProviderCallContext,
): Promise<SshAnswer> {
  ctx.signal.throwIfAborted();
  const workspace = workspaceOf(config);
  const proc = Bun.spawn(
    [
      client,
      ...sshOptions({
        knownHostsFile: workspace.knownHostsFile,
        identityFile: config.identityFile,
        port: host.port,
        controlDir: config.multiplex ? workspace.controlDir : undefined,
      }),
      "-l",
      config.user,
      "-T",
      host.host,
      "--",
      command,
    ],
    { stdin: "ignore", stdout: "pipe", stderr: "pipe", signal: ctx.signal },
  );
  const [code, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  ctx.signal.throwIfAborted();
  return { code, stdout, stderr };
}

/** The handle of a unit on a host: `<unit>@<host>:<port>`. */
function handleOf(unit: string, host: SshHost): string {
  return `${unit}@${host.host}:${host.port}`;
}

/** A handle split back into its unit and host, or `undefined` for one that is not this provider's. */
function parseHandle(
  config: SshSystemdRunConfig,
  handle: string,
): { unit: string; host: SshHost } | undefined {
  const at = handle.indexOf("@");
  if (at < 0) return undefined;
  const unit = handle.slice(0, at);
  if (
    !unit.startsWith(UNIT_PREFIX) ||
    !UNIT_BODY.test(unit.slice(UNIT_PREFIX.length))
  ) {
    return undefined;
  }
  const where = handle.slice(at + 1);
  const host = config.hosts.find((one) => `${one.host}:${one.port}` === where);
  return host === undefined ? undefined : { unit, host };
}

/** The characters `bun-jobs-summon.sh` takes in a unit's description. */
const FORCED_TEXT = /^[\w .:,()@+=/-]*$/;

/** The characters `bun-jobs-summon.sh` takes in an `-E` value. */
const FORCED_VALUE = /^[\w .:,@+=/-]*$/;

/** The characters `bun-jobs-summon.sh` takes in a summon argument, after its prefix. */
const FORCED_SUMMON = /^[\w.=-]+$/;

/** What every summon argument starts with. */
const SUMMON_PREFIX = "--bun-jobs-summon-";

/** The environment names systemd-run takes with `-E`. */
const ENV_NAME = /^[a-z_]\w*$/i;

/** An attempt's unit description: its readable names, for `systemctl status`. */
function describeAttempt(
  request: Pick<SummonRequest, "namespace" | "queue" | "group" | "id">,
): string {
  const kind = request.group === undefined ? "queue" : "group";
  return `bun-jobs ${request.namespace} ${kind} ${request.group ?? request.queue} (${request.id})`;
}

/**
 * The first part of a summon `bun-jobs-summon.sh` would refuse, as a
 * message naming it and the characters allowed, or `undefined` when it
 * would run it. The script's sets, which its tests hold this to.
 */
export function forcedCommandIssue(
  config: SshSystemdRunConfig,
  request: Pick<
    SummonRequest,
    "namespace" | "queue" | "group" | "id" | "env" | "argv" | "maxLifetimeMs"
  >,
): string | undefined {
  const description = describeAttempt(request);
  if (!FORCED_TEXT.test(description) || description.length > 256) {
    return `the unit's description ${JSON.stringify(description)} (from the namespace, the queue or group and the attempt's id) holds a character bun-jobs-summon.sh refuses, or is longer than 256: it takes letters, digits, space and _ . : , ( ) @ + = / -`;
  }
  for (const [name, value] of Object.entries(request.env)) {
    if (!FORCED_VALUE.test(value) || value.length > 4096) {
      return `the env value of ${name} holds a character bun-jobs-summon.sh refuses, or is longer than 4096: it takes letters, digits, space and _ . : , @ + = / -, so no quote, backslash, $, %, { or }. Put such a setting in a file on the host`;
    }
  }
  for (const word of request.argv) {
    if (
      !word.startsWith(SUMMON_PREFIX) ||
      !FORCED_SUMMON.test(word.slice(SUMMON_PREFIX.length))
    ) {
      return `the argument ${JSON.stringify(word)} is not one bun-jobs-summon.sh takes after the entry: --bun-jobs-summon- and then letters, digits and _ . = -`;
    }
  }
  if (String(request.maxLifetimeMs).length > 12) {
    return `the lifetime ${request.maxLifetimeMs} ms is longer than bun-jobs-summon.sh takes: 12 digits`;
  }
  for (const [option, path] of [
    ["bun", config.bun],
    ["entry", config.entry],
    ["workingDirectory", config.workingDirectory],
  ] as const) {
    if (path?.includes("'") === true) {
      return `the ${option} path holds a quote, which bun-jobs-summon.sh cannot read`;
    }
  }
  return undefined;
}

/** The remote command that starts an attempt's unit. */
export function startCommand(
  config: SshSystemdRunConfig,
  request: SummonRequest,
  unit: string,
): string {
  const description = describeAttempt(request);
  const words = [
    "systemd-run",
    "--user",
    `--unit=${unit}`,
    `--description=${description}`,
  ];
  words.push("-p", `RuntimeMaxSec=${request.maxLifetimeMs}ms`);
  words.push("-p", `TimeoutStopSec=${GRACE_MS}ms`, "-p", "KillSignal=SIGTERM");
  if (config.workingDirectory !== undefined) {
    words.push(`--working-directory=${config.workingDirectory}`);
  }
  for (const [name, value] of Object.entries(request.env)) {
    if (!ENV_NAME.test(name)) {
      throw new ProviderError(
        `${LABEL}: ${JSON.stringify(name)} is not an environment variable name systemd-run can set: letters, digits and _, not starting with a digit`,
        "misconfigured",
        { platformCode: "env-name" },
      );
    }
    words.push("-E", `${name}=${value}`);
  }
  words.push("--", config.bun, config.entry, ...request.argv);
  return shellJoin(words);
}

/** The properties `status()` asks for. */
const SHOW_PROPERTIES = "LoadState,ActiveState,SubState,Result,ExecMainStatus";

/** The remote command that reads several units' state on one host, in one call. */
export function showCommand(units: readonly string[]): string {
  return shellJoin([
    "systemctl",
    "--user",
    "show",
    `--property=${SHOW_PROPERTIES}`,
    ...units.map((unit) => `${unit}.service`),
  ]);
}

/** The remote command that stops one unit. */
export function stopCommand(unit: string): string {
  return shellJoin(["systemctl", "--user", "stop", `${unit}.service`]);
}

/** The remote command `validate()` reads systemd's version with. */
export const VERSION_COMMAND: string = shellJoin(["systemd-run", "--version"]);

/** The remote command `validate()` reads the user's lingering with. */
export const LINGER_COMMAND: string = shellJoin([
  "loginctl",
  "show-user",
  "--property=Linger",
]);

/** A unit's properties as a {@link UnitStatus}. */
function unitStatusOf(
  handle: string,
  unit: UnitProperties | undefined,
): UnitStatus {
  if (unit === undefined || unit.LoadState === "not-found") {
    // A transient unit is unloaded once it ends cleanly, so a unit this
    // provider started and systemd no longer knows exited 0 (or was stopped).
    // One that failed stays loaded, failed, with its result: no --collect.
    return {
      handle,
      state: "exited",
      exitCode: 0,
      detail: "ended cleanly; systemd keeps no unit that did",
    };
  }
  const code = Number(unit.ExecMainStatus);
  const exitCode = Number.isSafeInteger(code) ? code : undefined;
  switch (unit.ActiveState) {
    case "activating":
      return { handle, state: "pending" };
    case "active":
    case "deactivating":
    case "reloading":
      return { handle, state: "running" };
    case "failed":
      return {
        handle,
        state: "failed",
        ...(exitCode === undefined ? {} : { exitCode }),
        ...(unit.Result === undefined ? {} : { detail: unit.Result }),
      };
    default:
      return {
        handle,
        state:
          unit.Result === "success" || unit.Result === undefined
            ? "exited"
            : "failed",
        ...(exitCode === undefined ? {} : { exitCode }),
        ...(unit.Result === undefined || unit.Result === "success"
          ? {}
          : { detail: unit.Result }),
      };
  }
}

/** The client `ssh`, found once: the configured one, or the one on `PATH`. */
function sshClient(config: SshSystemdRunConfig): string {
  if (config.ssh !== undefined) return config.ssh;
  // The PATH of now: Bun.which alone reads the PATH the process started with.
  const found = Bun.which("ssh", { PATH: process.env.PATH ?? "" });
  if (found === null) {
    throw new ConfigError(
      `${LABEL} needs an ssh client: none is on PATH. Install OpenSSH's client, or give the ssh option its path`,
    );
  }
  return found;
}

/** The summon facet over a validated config. */
function sshSystemdRunFacet(config: SshSystemdRunConfig): SummonFacet {
  const client = sshClient(config);
  /** Runs one remote command on a host. */
  const run = async (
    host: SshHost,
    command: string,
    ctx: ProviderCallContext,
  ): Promise<SshAnswer> => await sshRun(config, client, host, command, ctx);

  /** Throws for an `ssh` that failed, or a remote command that could not run. */
  const checked = (
    host: SshHost,
    answer: SshAnswer,
    what: string,
  ): SshAnswer => {
    if (answer.code === 255) throw sshError(host, answer.stderr);
    if (answer.code === 126 || answer.code === 127) {
      throw new ProviderError(
        `${LABEL}: ${knownHostsName(host.host, host.port)} could not run ${what} (exit ${answer.code}): ${tail(answer.stderr)}`,
        "misconfigured",
        { platformCode: `exit-${answer.code}` },
      );
    }
    return answer;
  };

  const capabilities: SummonCapabilities = {
    style: "launch",
    // The unit name is the attempt's: systemd refuses a second unit of it.
    dedupe: { kind: "name", maxLength: KEY_MAX_LENGTH, charset: KEY_CHARSET },
    passes: "argv",
    bootBudgetMs: config.bootBudgetMs,
    shutdown: { signal: "SIGTERM", graceMs: GRACE_MS, graceMaxMs: GRACE_MS },
    // RuntimeMaxSec takes any lifetime: the unit ends when it runs out.
    maxLifetimeMs: null,
    enforcesLifetime: true,
    maxCountPerCall: 1,
    isolation: { boundary: "none", perJob: false, egress: "open" },
  };

  return {
    capabilities,

    // Behind the forced command, what it would refuse is refused here first.
    ...(config.forcedCommand
      ? {
          preflight: (request) => {
            const issue = forcedCommandIssue(config, request);
            if (issue !== undefined) {
              throw new ConfigError(`${LABEL} with forcedCommand: ${issue}`);
            }
          },
        }
      : {}),

    summon: async (request, ctx): Promise<SummonResult> => {
      if (config.forcedCommand) {
        const issue = forcedCommandIssue(config, request);
        if (issue !== undefined) {
          throw new ProviderError(
            `${LABEL} with forcedCommand: ${issue}`,
            "misconfigured",
            { platformCode: "forced-command" },
          );
        }
      }
      const host =
        config.hosts[hostIndex(request.dedupeKey, config.hosts.length)];
      const unit = unitName(
        request.namespace,
        request.group ?? request.queue,
        request.dedupeKey,
      );
      const answer = checked(
        host,
        await run(host, startCommand(config, request, unit), ctx),
        "systemd-run",
      );
      const handle = handleOf(unit, host);
      if (answer.code === 0) return { status: "started", handles: [handle] };
      if (isAlreadyLoaded(answer.stderr)) {
        return { status: "already-running", handles: [handle] };
      }
      throw new ProviderError(
        `${LABEL}: systemd-run on ${knownHostsName(host.host, host.port)} failed (exit ${answer.code}): ${tail(answer.stderr)}`,
        "misconfigured",
        { platformCode: `exit-${answer.code}` },
      );
    },

    status: async (handles, ctx) => {
      const byHost = new Map<SshHost, { handle: string; unit: string }[]>();
      const out = new Map<string, UnitStatus>();
      for (const handle of handles) {
        const parsed = parseHandle(config, handle);
        if (parsed === undefined) {
          out.set(handle, {
            handle,
            state: "unknown",
            detail: "not a handle of these hosts",
          });
          continue;
        }
        const list = byHost.get(parsed.host) ?? [];
        list.push({ handle, unit: parsed.unit });
        byHost.set(parsed.host, list);
      }
      for (const [host, units] of byHost) {
        const answer = checked(
          host,
          await run(host, showCommand(units.map((one) => one.unit)), ctx),
          "systemctl",
        );
        // `show` answers 0 for a unit it does not know: anything else is a
        // refusal (a forced command's exit 2) or a broken host.
        if (answer.code !== 0) {
          throw new ProviderError(
            `${LABEL}: systemctl show on ${knownHostsName(host.host, host.port)} failed (exit ${answer.code}): ${tail(answer.stderr)}`,
            "misconfigured",
            { platformCode: `exit-${answer.code}` },
          );
        }
        const blocks = parseShow(answer.stdout);
        units.forEach((one, index) => {
          out.set(one.handle, unitStatusOf(one.handle, blocks[index]));
        });
      }
      return handles.map((handle) => out.get(handle)!);
    },

    cancel: async (handles, ctx) => {
      for (const handle of handles) {
        const parsed = parseHandle(config, handle);
        if (parsed === undefined) continue;
        const answer = checked(
          parsed.host,
          await run(parsed.host, stopCommand(parsed.unit), ctx),
          "systemctl",
        );
        // 5: the unit is not loaded, so it has already ended.
        if (answer.code !== 0 && answer.code !== 5) {
          throw new ProviderError(
            `${LABEL}: could not stop ${parsed.unit} on ${knownHostsName(parsed.host.host, parsed.host.port)} (exit ${answer.code}): ${tail(answer.stderr)}`,
            "transient",
            { platformCode: `exit-${answer.code}` },
          );
        }
      }
    },
  };
}

/** The preflight on each host: reachable with the key, systemd there, lingering on. Starts nothing. */
async function sshSystemdRunValidate(
  config: SshSystemdRunConfig,
  ctx: ProviderCallContext,
): Promise<ProviderCheck[]> {
  const checks: ProviderCheck[] = [];
  let client: string;
  try {
    client = sshClient(config);
    checks.push({ id: "ssh", status: "pass" });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return [{ id: "ssh", status: "fail", detail }];
  }
  for (const host of config.hosts) {
    const where = knownHostsName(host.host, host.port);
    const call = async (command: string): Promise<SshAnswer> =>
      await sshRun(config, client, host, command, ctx);
    const version = await call(VERSION_COMMAND);
    if (version.code === 255) {
      checks.push({
        id: `host:${where}`,
        status: "fail",
        detail: sshError(host, version.stderr).message,
      });
      continue;
    }
    if (version.code !== 0) {
      checks.push({
        id: `host:${where}`,
        status: "fail",
        detail: `systemd-run --version exited ${version.code}: ${tail(version.stderr)}`,
      });
      continue;
    }
    checks.push({
      id: `host:${where}`,
      status: "pass",
      detail: version.stdout.split("\n")[0]?.trim() ?? "",
    });
    const linger = await call(LINGER_COMMAND);
    checks.push(
      linger.code === 0 && /Linger=yes/.test(linger.stdout)
        ? { id: `linger:${where}`, status: "pass" }
        : {
            id: `linger:${where}`,
            status: "warn",
            detail:
              linger.code === 0
                ? `lingering is off for ${config.user}: the units end when the user's last session does (loginctl enable-linger ${config.user})`
                : `could not be checked: ${tail(linger.stderr)}`,
          },
    );
  }
  return checks;
}

/**
 * A compute provider that starts each summoned unit as a transient systemd
 * user service on a host you already have, over SSH:
 * `systemd-run --user --unit=bun-jobs-… -p RuntimeMaxSec=…`.
 *
 * ```ts
 * import { sshSystemdRun } from "@bunnery/jobs/providers/ssh";
 *
 * const jobs = new BunJobs({
 *   driver: { type: "sql", url: process.env.DATABASE_URL! },
 *   summon: {
 *     emails: {
 *       summoner: sshSystemdRun({
 *         hosts: [{ host: "worker-1.example.com", hostKey: "ssh-ed25519 AAAAC3Nz…" }],
 *         user: "jobs",
 *         identityFile: "/run/secrets/bun-jobs-ed25519",
 *         bun: "/usr/local/bin/bun",
 *         entry: "/srv/app/worker.ts",
 *       }),
 *     },
 *   },
 * });
 * ```
 *
 * - **One unit per attempt**, named from a hash of the namespace, the queue
 *   (or group) and the attempt's dedupe key, on the host a hash of that key
 *   picks: a retried attempt finds its own unit "already loaded" and
 *   answers `already-running`.
 * - **The host key is pinned**: `StrictHostKeyChecking=yes` against a
 *   known-hosts file written from `hostKey`, never learned on first use;
 *   `BatchMode=yes`, so nothing ever waits on a prompt.
 * - **Every argument is quoted** for the remote shell; behind a forced
 *   command, the `bun-jobs-summon` script reads the same line without one.
 * - **The policy's env crosses as `-E` arguments**, which `ps` shows on both
 *   ends: never put a secret there.
 * - **Isolation is "none"**: a unit is a process of the login user.
 */
export const sshSystemdRun: ComputeProvider<
  SshSystemdRunOptions,
  SshSystemdRunConfig,
  true
> = defineComputeProvider<SshSystemdRunConfig, SshSystemdRunOptions>({
  name: "@bunnery/jobs:ssh",
  version: "0.1.0",
  kind: "ssh",
  displayName: "SSH with systemd-run",
  homepage:
    "https://github.com/bunnery/bunnery/blob/develop/packages/jobs/README.md#ssh-with-systemd-run-sshsystemdrun",
  apiVersion: {
    core: COMPUTE_PROVIDER_API.core,
    summon: COMPUTE_PROVIDER_API.summon,
  },
  config: sshSystemdRunSchema,
  describe: (config) => ({
    hosts: config.hosts
      .map((host) => knownHostsName(host.host, host.port))
      .join(", "),
    user: config.user,
    bun: config.bun,
    entry: config.entry,
    multiplex: String(config.multiplex),
    forcedCommand: String(config.forcedCommand),
  }),
  validate: sshSystemdRunValidate,
  summon: (config) => sshSystemdRunFacet(config),
});
