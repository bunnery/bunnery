/**
 * A `child-process` run ends when the program that started it dies.
 *
 * ```bash
 * bun 07-runner/parent-crash.ts
 * ```
 *
 * When a program is killed mid-run (`SIGKILL`, an out-of-memory kill, a
 * platform that stops it without waiting), it cannot stop its runs. On Linux
 * a `child-process` run's process has asked the kernel to end it then, so it
 * goes at once, whatever its handler is doing: here, a loop that never
 * yields, whose own event loop could never notice. Nothing records how that
 * run ended, since the process that would is gone.
 *
 * Elsewhere the child goes once it sees its link to the parent close: it
 * aborts the run's signal and exits when the handler returns, or the
 * runner's `closeTimeout` less 500 ms later. A handler that never yields
 * cannot see it, so this example only shows the Linux side.
 *
 * The points that are easy to get wrong:
 *
 * - **No grace on Linux.** The child is killed at once, with no abort and
 *   no `closeTimeout`: a handler that must leave something tidy when its
 *   program crashes cannot rely on its signal there.
 * - **Only from the main thread.** The kernel ties the child to the thread
 *   that started it, so a run started from a `Worker` goes by its link alone,
 *   as elsewhere.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { exampleNamespace, tempDir } from "../shared/backend";
import { check, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("A child-process run ends with its program");

if (process.platform !== "linux") {
  show(
    `skipped on ${process.platform}`,
    "a handler that never yields runs on there until it returns",
  );
  process.exit(0);
}

const beaconFile = join(tempDir("parent-crash"), "beat");

step("Start a program whose run never yields, then kill it with SIGKILL");
const owner = Bun.spawn(
  [
    process.execPath,
    new URL("./helpers/crashing-owner.ts", import.meta.url).pathname,
  ],
  {
    env: {
      ...process.env,
      BEACON_FILE: beaconFile,
      NAMESPACE: exampleNamespace("parent-crash"),
    },
    stdout: "pipe",
    stderr: "inherit",
  },
);
const reader = owner.stdout.getReader();
let printed = "";
while (!printed.includes("running")) {
  const chunk = await reader.read();
  if (chunk.done) {
    throw new Error("The program ended before its run started");
  }
  printed += new TextDecoder().decode(chunk.value);
}
show("the run is spinning, heartbeat", readFileSync(beaconFile, "utf8"));
owner.kill("SIGKILL");
await owner.exited;
show("program", `killed by ${owner.signalCode ?? "?"}`);

step("The run's process goes with it");
/** The heartbeat now, and again a moment later: equal once the run is gone. */
async function stopped(): Promise<boolean> {
  const before = existsSync(beaconFile) ? readFileSync(beaconFile, "utf8") : "";
  await Bun.sleep(200);
  return readFileSync(beaconFile, "utf8") === before;
}
// Generous for a loaded machine; the handler would spin for a minute.
await waitFor("the heartbeat to stop", stopped, { timeout: 20_000 });
check(
  "the heartbeat stopped, long before the handler's minute was up",
  await stopped(),
);

summary();
