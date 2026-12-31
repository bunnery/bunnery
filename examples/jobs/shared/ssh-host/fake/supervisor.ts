/**
 * The fake user manager for one unit: starts its command with the unit's
 * environment alone, stops it with `SIGTERM` (then `SIGKILL` after
 * `TimeoutStopSec`) when its `RuntimeMaxSec` runs out or `systemctl stop`
 * signals this process. A unit that ended cleanly is unloaded; one that
 * failed stays, failed, with its result, as systemd keeps it (measured on
 * systemd 259: an exit of 3 is `exit-code` with status 3, a `RuntimeMaxSec`
 * stop is `timeout` with status 15).
 */
import { rmSync } from "node:fs";
import { constants } from "node:os";
import process from "node:process";
import { readState, writeState } from "./state";

const path = process.argv[2];
const state = readState(path)!;
const child = Bun.spawn(state.command, {
  stdin: "ignore",
  stdout: "ignore",
  stderr: "ignore",
  ...(state.cwd === undefined ? {} : { cwd: state.cwd }),
  env: { PATH: "/usr/bin:/bin", HOME: process.env.HOME ?? "/", ...state.env },
});
writeState(path, {
  ...state,
  ActiveState: "active",
  supervisor: process.pid,
  mainPid: child.pid,
});

let stopping = false;
let timedOut = false;
/** Stops the main process as systemd does: SIGTERM, then SIGKILL after the timeout. */
function stop(): void {
  if (stopping) return;
  stopping = true;
  const current = readState(path);
  if (current !== undefined)
    writeState(path, { ...current, ActiveState: "deactivating" });
  child.kill("SIGTERM");
  setTimeout(() => {
    child.kill("SIGKILL");
  }, state.timeoutStopMs).unref();
}
process.on("SIGTERM", stop);
if (state.runtimeMaxMs !== undefined) {
  setTimeout(() => {
    timedOut = true;
    stop();
  }, state.runtimeMaxMs).unref();
}
const code = await child.exited;
/** The signals systemd counts as a clean end for a service. */
const CLEAN = new Set(["SIGHUP", "SIGINT", "SIGTERM", "SIGPIPE"]);
const signal = child.signalCode ?? undefined;
const clean =
  !timedOut && (signal === undefined ? code === 0 : CLEAN.has(signal));
if (clean) {
  rmSync(path, { force: true });
  rmSync(`${path}.lock`, { force: true });
} else {
  const now = readState(path) ?? state;
  writeState(path, {
    ...now,
    ActiveState: "failed",
    Result: timedOut
      ? "timeout"
      : signal === undefined
        ? "exit-code"
        : "signal",
    ExecMainStatus:
      signal === undefined ? code : (constants.signals[signal] ?? 0),
  });
}
process.exit(0);
