/**
 * The process that owns the runner in `parent-crash.ts`, started by that
 * example, which kills it with `SIGKILL` mid-run. Everything arrives in the
 * environment.
 *
 * It starts one `child-process` run of a handler that never yields, and
 * prints `running` once the run's first heartbeat is written.
 */
import { existsSync } from "node:fs";
import process from "node:process";
import { noopLogger } from "@bunnery/common";
import { BunRunner } from "@bunnery/jobs";

const beaconFile = process.env.BEACON_FILE ?? "";

const runner = new BunRunner({
  id: "parent-crash",
  namespace: process.env.NAMESPACE ?? "parent-crash",
  file: new URL("../handlers/busy-heartbeat.ts", import.meta.url),
  executionMode: "child-process",
  logger: noopLogger,
});

await runner.start();
// The handler spins for a minute, unless something ends its process first.
void runner.trigger({ args: { beaconFile, spinMs: 60_000 } }).catch(() => {});
while (!existsSync(beaconFile)) {
  await Bun.sleep(10);
}
console.log("running");
// Held open until the example kills it.
setInterval(() => {}, 1 << 30);
