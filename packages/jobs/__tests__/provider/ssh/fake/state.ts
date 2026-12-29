/**
 * What the fake host's commands share: where its files are, and a unit's
 * state file. Everything lives under `FAKE_SSH_DIR`, one directory per
 * test; nothing outside it is touched.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

/** One host the fake answers for, keyed `host:port` in `hosts.json`. */
export interface FakeHostEntry {
  /** The host's public key, as a known-hosts line holds it after the name. */
  key: string;
  /** The user the key logs in as. */
  user: string;
  /** How `ssh` to it fails, when it does. */
  fault?:
    "denied" | "refused" | "resolve" | "timeout" | "dropped" | "no-systemd";
  /** Whether the user lingers. Defaults to `true`. */
  linger?: boolean;
}

/** The fake's configuration file. */
export interface FakeConfig {
  /** The hosts, by `host:port`. */
  hosts: Record<string, FakeHostEntry>;
  /**
   * Run the host's real `systemd-run`, `systemctl` and `loginctl` instead of
   * the fakes: a test against this machine's own user manager.
   */
  realSystemd?: boolean;
  /**
   * A forced command, as `command="…"` in authorized_keys sets one: `sshd`
   * runs this script with the asked command in `SSH_ORIGINAL_COMMAND`
   * instead of handing it to a shell.
   */
  forcedCommand?: string;
}

/** One unit's state, as the fake systemd keeps it. */
export interface FakeUnitState {
  /** The unit's name, without `.service`. */
  unit: string;
  /**
   * `activating`, `active`, `deactivating` or `failed`. A unit that ended
   * cleanly has no file: systemd unloads it.
   */
  ActiveState: string;
  /** Why a failed unit failed: `exit-code`, `signal`, `timeout`. */
  Result?: string;
  /** A failed unit's exit status, or the signal's number. */
  ExecMainStatus?: number;
  /** The command, absolute, and its arguments. */
  command: string[];
  /** What `-E` set: the unit's whole environment beside `PATH` and `HOME`. */
  env: Record<string, string>;
  /** `--working-directory`, when given. */
  cwd?: string;
  /** `RuntimeMaxSec`, in ms, when given. */
  runtimeMaxMs?: number;
  /** `TimeoutStopSec`, in ms. */
  timeoutStopMs: number;
  /** `--description`. */
  description?: string;
  /** The supervisor's pid. */
  supervisor?: number;
  /** The main process's pid, once started. */
  mainPid?: number;
}

/** The fake's directory. */
export function fakeDir(): string {
  const dir = process.env.FAKE_SSH_DIR;
  if (dir === undefined) throw new Error("FAKE_SSH_DIR is not set");
  return dir;
}

/** The fake's configuration. */
export function readConfig(dir = fakeDir()): FakeConfig {
  return JSON.parse(
    readFileSync(join(dir, "hosts.json"), "utf8"),
  ) as FakeConfig;
}

/** The directory a host's units are kept in. */
export function unitsDir(host: string, dir = fakeDir()): string {
  return join(dir, "units", host.replaceAll(/[^\w.-]/g, "_"));
}

/** A unit's state file. */
export function statePath(host: string, unit: string, dir = fakeDir()): string {
  return join(unitsDir(host, dir), `${unit}.json`);
}

/** A unit's state, or `undefined` once it has ended. */
export function readState(path: string): FakeUnitState | undefined {
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as FakeUnitState;
  } catch {
    // Read while being replaced: the rename makes the next read whole.
    return undefined;
  }
}

/** Writes a unit's state whole, by a rename. */
export function writeState(path: string, state: FakeUnitState): void {
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(state));
  renameSync(temporary, path);
}

/** Appends one line to the fake's call log. */
export function logCall(
  record: Record<string, unknown>,
  dir = fakeDir(),
): void {
  writeFileSync(join(dir, "calls.jsonl"), `${JSON.stringify(record)}\n`, {
    flag: "a",
  });
}
