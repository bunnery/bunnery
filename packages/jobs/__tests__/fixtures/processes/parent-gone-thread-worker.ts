import { existsSync } from "node:fs";
import process from "node:process";
import { noopLogger } from "@bunnery/common";
import { BunRunner } from "../../../lib/index";

/**
 * The `Worker` of `parent-gone-thread.ts`: starts a child-process run that
 * runs on for a minute whatever its signal says, waits for it to report,
 * and then ends this thread.
 */

const report = process.env.REPORT_FILE ?? "";
const runner = new BunRunner({
  id: `parent-gone-thread-${process.pid}`,
  namespace: `parent-gone-thread-${process.pid}`,
  file: new URL("../handlers/parent-gone.ts", import.meta.url),
  closeTimeout: 5_000,
  logger: noopLogger,
});
await runner.start();
void runner
  .trigger({
    args: { report, aborted: process.env.ABORTED_FILE ?? "", mode: "ignore" },
  })
  .catch(() => {});
const by = Date.now() + 30_000;
while (!existsSync(report) && Date.now() < by) {
  await Bun.sleep(10);
}
process.exit(0);
