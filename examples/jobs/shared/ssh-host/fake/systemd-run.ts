/**
 * A fake `systemd-run --user`: the options `sshSystemdRun` sends, the unit
 * name as the dedupe (a second start of a loaded unit fails with systemd's
 * own words and exit 1, measured on systemd 259), and a supervisor process
 * in place of the user manager, which runs the command and enforces
 * `RuntimeMaxSec` and `TimeoutStopSec`.
 */
import { closeSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fakeDir, statePath, unitsDir, writeState } from "./state";

/** A systemd time span the provider sends: `<n>ms`, or seconds. */
function span(value: string): number {
  const ms = /^(\d+)ms$/.exec(value);
  if (ms !== null) return Number(ms[1]);
  const seconds = /^(\d+)s?$/.exec(value);
  if (seconds !== null) return Number(seconds[1]) * 1_000;
  process.stderr.write(`Failed to parse time span "${value}".\n`);
  process.exit(1);
}

const args = process.argv.slice(2);
if (args.includes("--version")) {
  process.stdout.write("systemd 259 (259.9-fake)\n+PAM +AUDIT\n");
  process.exit(0);
}
let user = false;
let unit: string | undefined;
let description: string | undefined;
let cwd: string | undefined;
let runtimeMaxMs: number | undefined;
let timeoutStopMs = 90_000;
const env: Record<string, string> = {};
let index = 0;
for (; index < args.length; index++) {
  const arg = args[index];
  if (arg === "--") {
    index += 1;
    break;
  }
  if (arg === "--user") user = true;
  else if (arg === "--collect") {
    process.stderr.write(
      "fake systemd-run: sshSystemdRun never sends --collect: a failed unit stays loaded\n",
    );
    process.exit(1);
  } else if (arg.startsWith("--unit=")) unit = arg.slice(7);
  else if (arg.startsWith("--description=")) description = arg.slice(14);
  else if (arg.startsWith("--working-directory=")) cwd = arg.slice(20);
  else if (arg === "-E" || arg === "-p") {
    const value = args[++index] ?? "";
    const at = value.indexOf("=");
    const key = value.slice(0, at);
    const set = value.slice(at + 1);
    if (arg === "-E") env[key] = set;
    else if (key === "RuntimeMaxSec") runtimeMaxMs = span(set);
    else if (key === "TimeoutStopSec") timeoutStopMs = span(set);
    else if (key !== "KillSignal") {
      process.stderr.write(`Unknown assignment: ${value}\n`);
      process.exit(1);
    }
  } else if (!arg.startsWith("-")) break;
  else {
    process.stderr.write(`systemd-run: unrecognized option '${arg}'\n`);
    process.exit(1);
  }
}
const command = args.slice(index);
if (!user || unit === undefined || command.length === 0) {
  process.stderr.write(
    "fake systemd-run: needs --user, --unit= and a command\n",
  );
  process.exit(1);
}
const host = process.env.FAKE_HOST!;
const dir = fakeDir();
mkdirSync(unitsDir(host, dir), { recursive: true });
const path = statePath(host, unit, dir);
// The unit's name is taken atomically, as the user manager does.
let lock: number;
try {
  lock = openSync(`${path}.lock`, "wx");
} catch {
  process.stderr.write(
    `Failed to start transient service unit: Unit ${unit}.service was already loaded or has a fragment file.\n`,
  );
  process.exit(1);
}
closeSync(lock);
writeState(path, {
  unit,
  ActiveState: "activating",
  command,
  env,
  ...(cwd === undefined ? {} : { cwd }),
  ...(runtimeMaxMs === undefined ? {} : { runtimeMaxMs }),
  timeoutStopMs,
  ...(description === undefined ? {} : { description }),
});
const supervisor = Bun.spawn(
  [process.execPath, join(import.meta.dir, "supervisor.ts"), path],
  {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    env: { FAKE_SSH_DIR: dir, PATH: process.env.PATH ?? "/usr/bin:/bin" },
  },
);
supervisor.unref();
process.stderr.write(`Running as unit: ${unit}.service; invocation ID: fake\n`);
process.exit(0);
