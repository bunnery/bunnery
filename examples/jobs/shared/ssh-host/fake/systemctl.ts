/**
 * A fake `systemctl --user`: `show --property=…` for several units, one
 * block each, a blank line between (an ended unit reads `not-found`, as
 * systemd unloads a unit that ended cleanly; a failed one stays, with its result), and `stop`, which waits for the unit to end and
 * answers exit 5 for one that is not loaded, and `reset-failed`, which
 * unloads the failed units it names.
 */
import { rmSync } from "node:fs";
import process from "node:process";
import { readState, statePath } from "./state";

const args = process.argv.slice(2);
if (args[0] !== "--user") {
  process.stderr.write("fake systemctl: sshSystemdRun always sends --user\n");
  process.exit(1);
}
const host = process.env.FAKE_HOST!;
const verb = args[1];
/** A unit name without `.service`. */
const bare = (name: string): string => name.replace(/\.service$/, "");

if (verb === "show") {
  const properties = (args.find((arg) => arg.startsWith("--property=")) ?? "")
    .slice(11)
    .split(",");
  const units = args.slice(2).filter((arg) => !arg.startsWith("-"));
  const blocks = units.map((name) => {
    const state = readState(statePath(host, bare(name)));
    const values: Record<string, string> =
      state === undefined
        ? {
            LoadState: "not-found",
            ActiveState: "inactive",
            SubState: "dead",
            Result: "success",
            ExecMainStatus: "0",
          }
        : {
            LoadState: "loaded",
            ActiveState: state.ActiveState,
            SubState:
              state.ActiveState === "active"
                ? "running"
                : state.ActiveState === "failed"
                  ? "failed"
                  : "start",
            Result: state.Result ?? "success",
            ExecMainStatus: String(state.ExecMainStatus ?? 0),
          };
    return properties.map((key) => `${key}=${values[key] ?? ""}`).join("\n");
  });
  process.stdout.write(`${blocks.join("\n\n")}\n`);
  process.exit(0);
}
if (verb === "stop") {
  const name = bare(args[2] ?? "");
  const path = statePath(host, name);
  const state = readState(path);
  // Stopping a failed unit leaves it failed, and succeeds.
  if (state?.ActiveState === "failed") process.exit(0);
  if (state === undefined) {
    process.stderr.write(
      `Failed to stop ${name}.service: Unit ${name}.service not loaded.\n`,
    );
    process.exit(5);
  }
  // The supervisor may not have recorded itself yet: wait for it.
  const deadline = Date.now() + state.timeoutStopMs + 5_000;
  let signalled = false;
  while (Date.now() < deadline) {
    const now = readState(path);
    if (now === undefined || now.ActiveState === "failed") process.exit(0);
    if (!signalled && now.supervisor !== undefined) {
      process.kill(now.supervisor, "SIGTERM");
      signalled = true;
    }
    await Bun.sleep(20);
  }
  process.stderr.write(`Job for ${name}.service timed out.\n`);
  process.exit(1);
}
if (verb === "reset-failed") {
  for (const name of args.slice(2)) {
    const path = statePath(host, bare(name));
    if (readState(path)?.ActiveState !== "failed") continue;
    rmSync(path, { force: true });
    rmSync(`${path}.lock`, { force: true });
  }
  process.exit(0);
}
process.stderr.write(`Unknown command verb '${verb ?? ""}'.\n`);
process.exit(1);
